"""Relay store for sealed pre-alerts. Holds ciphertext only; every row is erasable and expires.

RELAY_STORE=memory   (default) process memory, gone on restart.
RELAY_STORE=supabase (optional) hosted Postgres in the EU region via PostgREST. Needs SUPABASE_URL and
                     SUPABASE_SERVICE_KEY in the environment or backend/.env, and this table:

    create table prealert_relay (
      case_id text not null,
      target_hospital_id text not null,
      ciphertext_b64 text not null,
      created_at timestamptz not null,
      expires_at timestamptz not null,
      digest text
    );
    create index on prealert_relay (case_id);
    alter table prealert_relay enable row level security;   -- only the service key may read/write

Rows expire after settings.prealert_ttl_min; expired rows are purged lazily on every read/write.
"""
from __future__ import annotations  # method named `list` shadows the builtin inside class bodies

import os
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Protocol

import httpx

from app.cases.models import RelayRecord
from app.settings import BACKEND_DIR, settings


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_iso(value: str) -> datetime:
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def expiry_for(created: datetime) -> datetime:
    return created + timedelta(minutes=settings.prealert_ttl_min)


class RelayStore(Protocol):
    name: str

    async def put(self, record: RelayRecord) -> None: ...

    async def list(self, hospital_id: str | None = None, case_id: str | None = None) -> list[RelayRecord]: ...

    async def delete_case(self, case_id: str) -> list[RelayRecord]:
        """Erase every row of a case; returns the erased rows (so their removal can be broadcast)."""
        ...

    async def purge_expired(self, now: datetime | None = None) -> int: ...


class MemoryRelayStore:
    name = "memory"

    def __init__(self) -> None:
        self._rows: list[RelayRecord] = []

    async def put(self, record: RelayRecord) -> None:
        await self.purge_expired()
        self._rows.append(record.model_copy())

    async def list(self, hospital_id: str | None = None, case_id: str | None = None) -> list[RelayRecord]:
        await self.purge_expired()
        return [r.model_copy() for r in self._rows
                if (hospital_id is None or r.target_hospital_id == hospital_id)
                and (case_id is None or r.case_id == case_id)]

    async def delete_case(self, case_id: str) -> list[RelayRecord]:
        erased = [r for r in self._rows if r.case_id == case_id]
        self._rows = [r for r in self._rows if r.case_id != case_id]
        return erased

    async def purge_expired(self, now: datetime | None = None) -> int:
        now = now or utcnow()
        before = len(self._rows)
        self._rows = [r for r in self._rows if parse_iso(r.expires_at) > now]
        return before - len(self._rows)

    def clear(self) -> None:
        self._rows.clear()


class SupabaseRelayStore:
    """Same interface over Supabase PostgREST. Uses the service key server-side only."""
    name = "supabase"
    table = "prealert_relay"

    def __init__(self, url: str, service_key: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._base = f"{url.rstrip('/')}/rest/v1/{self.table}"
        self._headers = {"apikey": service_key, "Authorization": f"Bearer {service_key}",
                         "Content-Type": "application/json"}
        self._transport = transport

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(headers=self._headers, timeout=10, transport=self._transport)

    async def put(self, record: RelayRecord) -> None:
        await self.purge_expired()
        async with self._client() as client:
            (await client.post(self._base, json=record.model_dump(mode="json"))).raise_for_status()

    async def list(self, hospital_id: str | None = None, case_id: str | None = None) -> list[RelayRecord]:
        await self.purge_expired()
        params = {"select": "*", "order": "created_at.desc"}
        if hospital_id is not None:
            params["target_hospital_id"] = f"eq.{hospital_id}"
        if case_id is not None:
            params["case_id"] = f"eq.{case_id}"
        async with self._client() as client:
            resp = await client.get(self._base, params=params)
            resp.raise_for_status()
        return [RelayRecord(**_normalise_row(row)) for row in resp.json()]

    async def delete_case(self, case_id: str) -> list[RelayRecord]:
        async with self._client() as client:
            resp = await client.delete(self._base, params={"case_id": f"eq.{case_id}"},
                                       headers={"Prefer": "return=representation"})
            resp.raise_for_status()
        return [RelayRecord(**_normalise_row(row)) for row in resp.json()]

    async def purge_expired(self, now: datetime | None = None) -> int:
        async with self._client() as client:
            resp = await client.delete(self._base, params={"expires_at": f"lte.{iso(now or utcnow())}"},
                                       headers={"Prefer": "return=representation"})
            resp.raise_for_status()
        return len(resp.json())


def _normalise_row(row: dict) -> dict:
    """Postgres returns timestamptz as '2026-12-04T10:00:00+00:00'; keep the wire format ('...Z')."""
    out = dict(row)
    for key in ("created_at", "expires_at"):
        if isinstance(out.get(key), str):
            out[key] = iso(parse_iso(out[key]))
    return out


def _env(name: str) -> str | None:
    if os.environ.get(name):
        return os.environ[name]
    from dotenv import dotenv_values  # python-dotenv ships with pydantic-settings / uvicorn[standard]
    return dotenv_values(BACKEND_DIR / ".env").get(name) or None


@lru_cache
def get_relay_store() -> RelayStore:
    if settings.relay_store == "supabase":
        url, key = _env("SUPABASE_URL"), _env("SUPABASE_SERVICE_KEY")
        if not url or not key:
            raise RuntimeError("RELAY_STORE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_KEY")
        return SupabaseRelayStore(url, key)
    return MemoryRelayStore()
