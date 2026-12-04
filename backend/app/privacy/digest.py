"""Salted event digests on a (simulated) public ledger — Hedera HCS is the stretch target.

digest = sha256(salt || canonical_json(event)), with a fresh 32-byte random salt per event.
Public ledger entries are {event, digest, ts} — NO case id, timestamps truncated to the minute.
The salts stay off-chain in a case_id -> salts map. Whoever holds the salt + event facts can later prove
the event happened at that time (audit). Erasure deletes the salts: the digests stay public but can no
longer be linked to anything (a 256-bit salt makes brute-forcing the event facts infeasible).
"""
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel

from app.privacy.seal import canonical_json

LedgerEvent = Literal["alarm", "routing", "prealert", "arrival", "needle", "groin"]
SALT_BYTES = 32


class LedgerEntry(BaseModel):
    event: LedgerEvent
    digest: str            # hex sha256
    ts: str                # ISO-8601 UTC, minute precision


@dataclass(frozen=True)
class SaltRecord:
    event: LedgerEvent
    salt: bytes
    digest: str


def compute_digest(salt: bytes, event: dict[str, Any]) -> str:
    return hashlib.sha256(salt + canonical_json(event)).hexdigest()


def _minute_ts(now: datetime | None = None) -> str:
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(second=0, microsecond=0)
    return now.isoformat().replace("+00:00", "Z")


class DigestLedger:
    def __init__(self) -> None:
        self._entries: list[LedgerEntry] = []
        self._salts: dict[str, list[SaltRecord]] = {}

    def record(self, case_id: str, event: LedgerEvent, facts: dict[str, Any]) -> str:
        """Hash one case event, publish the digest, keep the salt off-ledger. Returns the digest."""
        salt = secrets.token_bytes(SALT_BYTES)
        digest = compute_digest(salt, {"event": event, "case_id": case_id, **facts})
        self._salts.setdefault(case_id, []).append(SaltRecord(event=event, salt=salt, digest=digest))
        self._entries.append(LedgerEntry(event=event, digest=digest, ts=_minute_ts()))
        return digest

    def entries(self) -> list[LedgerEntry]:
        return [e.model_copy() for e in self._entries]

    def salts_for(self, case_id: str) -> list[SaltRecord]:
        return list(self._salts.get(case_id, []))

    def verify(self, case_id: str, event: LedgerEvent, facts: dict[str, Any], digest: str) -> bool:
        """Audit: does `digest` match these event facts under one of the case's (still existing) salts?"""
        body = {"event": event, "case_id": case_id, **facts}
        return any(s.digest == digest and compute_digest(s.salt, body) == digest for s in self.salts_for(case_id))

    def erase(self, case_id: str) -> int:
        """GDPR erasure: drop the case's salts. Returns how many salts were deleted."""
        return len(self._salts.pop(case_id, []))

    def clear(self) -> None:
        self._entries.clear()
        self._salts.clear()


ledger = DigestLedger()
