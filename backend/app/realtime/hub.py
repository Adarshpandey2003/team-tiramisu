"""WebSocket hub: rooms keyed by (role, id) and a privacy-aware fan-out (docs/api-contract.md).

  dispatch/*, region/*  every event; data.case = full Case (+ data.record for pre-alerts).
  ambulance/{unit_id}   case.* and status.changed only, only for cases assigned to that unit.
  hospital/{id}         prealert.new / prealert.deleted -> data.record (ciphertext, sent to ALL hospitals,
                        so the others visibly see a locked alert); status.changed -> {event, at} only, and
                        only to hospitals the case was pre-alerted to; case.deleted -> case_id only.
                        Hospitals never receive plaintext case data over the socket.

`view_for` is a pure function so the policy is unit-testable without sockets.
"""
import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

from app.cases.models import Case, RelayRecord

logger = logging.getLogger(__name__)

ROLES = ("dispatch", "ambulance", "hospital", "region")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


@dataclass(frozen=True)
class Broadcast:
    """One server-side event before it is tailored per room."""
    type: str
    case_id: str | None
    case: dict[str, Any] | None = None                 # full Case JSON (dispatch/region/ambulance only)
    unit_ids: frozenset[str] = frozenset()             # ambulance rooms that may see this case
    record: dict[str, Any] | None = None               # RelayRecord JSON (ciphertext)
    status: dict[str, Any] | None = None               # {event, at}
    status_hospital_ids: frozenset[str] = frozenset()  # hospital rooms that receive status.changed
    extra: dict[str, Any] = field(default_factory=dict)
    ts: str = field(default_factory=now_iso)

    @classmethod
    def for_case(cls, type_: str, case: Case, **kwargs: Any) -> "Broadcast":
        units = set(kwargs.pop("unit_ids", ()))
        if case.unit_id:
            units.add(case.unit_id)
        record: RelayRecord | None = kwargs.pop("record", None)
        return cls(type=type_, case_id=case.id, case=case.model_dump(mode="json"), unit_ids=frozenset(units),
                   record=record.model_dump(mode="json") if record else None, **kwargs)


def view_for(role: str, room_id: str, b: Broadcast) -> dict[str, Any] | None:
    """The WsEvent this room may see for broadcast `b`, or None if it must not receive it."""
    if role in ("dispatch", "region"):
        data: dict[str, Any] = {}
        if b.case is not None:
            data["case"] = b.case
        if b.record is not None:
            data["record"] = b.record
        data.update(b.status or {})
        data.update(b.extra)
    elif role == "ambulance":
        if not (b.type.startswith("case.") or b.type == "status.changed") or room_id not in b.unit_ids:
            return None
        data = {"case": b.case} if b.case is not None else {}
        data.update(b.status or {})
        data.update(b.extra)
    elif role == "hospital":
        if b.type in ("prealert.new", "prealert.deleted"):
            data = {"record": b.record}
        elif b.type == "status.changed" and room_id in b.status_hospital_ids:
            data = dict(b.status or {})
        elif b.type == "case.deleted":
            data = {}
        else:
            return None
    else:
        return None
    return {"type": b.type, "case_id": b.case_id, "data": data, "ts": b.ts}


class Hub:
    def __init__(self) -> None:
        self.rooms: dict[tuple[str, str], set[WebSocket]] = {}

    async def connect(self, ws: WebSocket, role: str, room_id: str) -> None:
        await ws.accept()
        self.rooms.setdefault((role, room_id), set()).add(ws)
        await ws.send_json({"type": "hello", "case_id": None, "data": {"role": role, "id": room_id},
                            "ts": now_iso()})

    def disconnect(self, ws: WebSocket, role: str, room_id: str) -> None:
        sockets = self.rooms.get((role, room_id))
        if sockets is None:
            return
        sockets.discard(ws)
        if not sockets:
            del self.rooms[(role, room_id)]

    def connection_count(self) -> int:
        return sum(len(s) for s in self.rooms.values())

    async def publish(self, b: Broadcast) -> int:
        """Send `b` to every room allowed to see it. Returns the number of sockets reached."""
        sends: list[tuple[str, str, WebSocket, dict[str, Any]]] = []
        for (role, room_id), sockets in list(self.rooms.items()):
            message = view_for(role, room_id, b)
            if message is not None:
                sends.extend((role, room_id, ws, message) for ws in list(sockets))
        results = await asyncio.gather(*(ws.send_json(msg) for _, _, ws, msg in sends), return_exceptions=True)
        delivered = 0
        for (role, room_id, ws, _), result in zip(sends, results):
            if isinstance(result, Exception):
                logger.info("dropping dead socket %s/%s (%s)", role, room_id, type(result).__name__)
                self.disconnect(ws, role, room_id)
            else:
                delivered += 1
        return delivered

    def clear(self) -> None:
        self.rooms.clear()


hub = Hub()
