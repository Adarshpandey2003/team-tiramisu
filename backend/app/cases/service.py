"""Case lifecycle: create -> dispatch -> RACE (re-decide) -> pre-alert (sealed) -> status -> erasure.

Every mutation updates the in-memory store under its lock, writes a salted digest to the ledger where
relevant, and broadcasts a WsEvent through the realtime hub (privacy-aware fan-out lives in the hub).
Routing is only reached through app.routing.service.decide(); if routing is unavailable the case keeps
decision=None instead of failing. Logging contains case ids and event types only, never case content.
"""
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import Literal

import yaml

from app.cases.models import (Case, CaseStatus, CaseTimestamps, CreateCaseRequest, HospitalStatusRequest,
                              HospitalStatusResponse, PrealertPayload, RaceRequest, RelayRecord, RoutingOptions,
                              StatusRequest, UpdateCaseRequest)
from app.cases.store import store
from app.privacy import keys
from app.privacy.digest import ledger
from app.privacy.relay import expiry_for, get_relay_store, iso, parse_iso, utcnow
from app.privacy.seal import seal_for
from app.realtime.hub import Broadcast, hub
from app.routing import service as routing_service
from app.routing.config import load_time_constants
from app.routing.models import DecideRequest, Decision

logger = logging.getLogger(__name__)

STATUS_ORDER: tuple[CaseStatus, ...] = ("new", "dispatched", "on_scene", "transporting", "arrived", "treated", "closed")
EVENT_STATUS: dict[str, CaseStatus] = {"on_scene": "on_scene", "transporting": "transporting", "arrived": "arrived",
                                       "needle": "treated", "groin": "treated", "closed": "closed"}
EVENT_TIMESTAMP = {"on_scene", "arrived", "needle", "groin"}          # events with a CaseTimestamps field
EVENT_LEDGER = {"arrived": "arrival", "needle": "needle", "groin": "groin"}
DEFAULT_LVO_THRESHOLD = 5
ROUTING_OPTION_FIELDS: tuple[str, ...] = tuple(RoutingOptions.model_fields)


class CaseNotFound(LookupError):
    pass


class CaseConflict(ValueError):
    """The request is valid but not in the case's current state (-> 409)."""


class InvalidRequest(ValueError):
    """Bad input the schema could not catch (-> 400/422)."""


class Forbidden(PermissionError):
    """The caller may not act on this case (-> 403), e.g. a hospital that was not pre-alerted."""


# --------------------------------------------------------------------------- helpers

def _now() -> datetime:
    return utcnow()


def _normalise_iso(value: str) -> str:
    try:
        return iso(parse_iso(value))
    except ValueError as exc:
        raise InvalidRequest(f"not an ISO-8601 time: {value!r}") from exc


def minutes_since(value: str | None, now: datetime) -> float | None:
    """Minutes from an ISO time to `now` (>= 0). None if missing or unparsable (e.g. a free-text phrase)."""
    if not value:
        return None
    try:
        return max(0.0, round((now - parse_iso(value)).total_seconds() / 60, 1))
    except ValueError:
        return None


def lvo_threshold() -> int:
    try:
        return int(load_time_constants()[0].race_lvo_threshold)
    except (OSError, ValueError, yaml.YAMLError):
        return DEFAULT_LVO_THRESHOLD


def _advance(case: Case, status: CaseStatus) -> None:
    """Status only moves forward (a late 'needle' after 'groin' keeps 'treated')."""
    if STATUS_ORDER.index(status) > STATUS_ORDER.index(case.status):
        case.status = status


def _require(case_id: str) -> Case:
    case = store.get(case_id)
    if case is None:
        raise CaseNotFound(case_id)
    return case


def _require_open(case_id: str) -> Case:
    case = _require(case_id)
    if case.status == "closed":
        raise CaseConflict(f"case {case_id} is closed")
    return case


def _decide(case: Case, phase: Literal["dispatch", "scene"], now: datetime) -> Decision | None:
    req = DecideRequest(lat=case.location.lat, lng=case.location.lng, race=case.race_score,
                        lkw_minutes_ago=minutes_since(case.lkw_iso, now), anticoagulants=case.anticoagulants,
                        phase=phase, helicopter_available=bool(case.helicopter_available),
                        profile=case.time_profile, decision_mode=case.decision_mode, response_min=case.response_min)
    try:
        return routing_service.decide(req)
    except NotImplementedError:
        logger.warning("routing not implemented yet; case %s keeps decision=None", case.id)
    except Exception:  # a routing failure must never lose the case
        logger.exception("routing failed for case %s; decision=None", case.id)
    return None


def _scene_phase(case: Case) -> bool:
    """Re-decide as 'scene' once the crew has a RACE score or is on scene, else as 'dispatch'."""
    return case.race_score is not None or STATUS_ORDER.index(case.status) >= STATUS_ORDER.index("on_scene")


def _record_routing(case_id: str, case: Case, now: datetime) -> str:
    d = case.decision
    return ledger.record(case_id, "routing", {
        "at": iso(now), "race": case.race_score,
        "recommended": d.recommended if d else None,
        "hospital": d.recommended_hospital_id if d else None,
        "constants_version": d.constants_version if d else None,
    })


def _drive_minutes(case: Case, hospital_id: str) -> float | None:
    """Drive time to a hospital outside the decision's strategies; None if routing cannot answer."""
    try:
        return routing_service.drive_minutes(case.location.lat, case.location.lng, hospital_id)
    except Exception:  # an ETA is nice to have; it must never block the pre-alert
        logger.exception("drive time lookup failed for case %s", case.id)
        return None


def build_prealert_payload(case: Case, hospital_id: str, now: datetime) -> PrealertPayload:
    """Minimised: no name, address, phone, coordinates or age. `age_band` stays in the schema for compatibility
    but is always null (challenge handout: routing needs no age, privacy by design)."""
    decision = case.decision
    strategy, eta_iso = "unknown", None
    if decision is not None:
        match = next((s for s in decision.strategies if s.first_hospital_id == hospital_id), None)
        if decision.recommended_hospital_id == hospital_id:
            strategy = decision.recommended
        elif match is not None:
            strategy = match.key
        else:
            strategy = "manual"
        if match is not None:
            eta_iso = iso(now + timedelta(minutes=match.drive_to_first_min))
        lvo = decision.lvo_suspected
    else:
        lvo = case.race_score is not None and case.race_score >= lvo_threshold()
    if eta_iso is None:            # manual reroute (or no decision): ask the routing provider directly
        minutes = _drive_minutes(case, hospital_id)
        if minutes is not None:
            eta_iso = iso(now + timedelta(minutes=minutes))
    return PrealertPayload(case_id=case.id, race=case.race_score, lvo_suspected=lvo,
                           last_known_well=case.lkw_iso, anticoagulants=case.anticoagulants,
                           age_band=None, eta_iso=eta_iso, strategy=strategy, unit_id=case.unit_id)


async def _hospitals_alerted(case: Case) -> frozenset[str]:
    rows = await get_relay_store().list(case_id=case.id)
    ids = {r.target_hospital_id for r in rows}
    if case.prealert_hospital_id:
        ids.add(case.prealert_hospital_id)
    return frozenset(ids)


# --------------------------------------------------------------------------- queries

async def list_cases(unit_id: str | None = None) -> list[Case]:
    """All cases (dispatch), or only those assigned to `unit_id` (ambulance: no other crews' addresses)."""
    return [c.model_copy(deep=True) for c in store.all() if unit_id is None or c.unit_id == unit_id]


async def get_case(case_id: str) -> Case:
    return _require(case_id).model_copy(deep=True)


# --------------------------------------------------------------------------- mutations

async def create_case(req: CreateCaseRequest) -> Case:
    now = _now()
    ext = req.extraction
    async with store.lock:
        case = Case(
            id=store.new_id(),
            location=req.location,
            address_text=req.address_text,
            callback_number=req.callback_number,
            extraction=ext,
            lkw_iso=_normalise_iso(req.lkw_iso) if req.lkw_iso else None,
            anticoagulants=req.anticoagulants if req.anticoagulants is not None else (ext.anticoagulants if ext else None),
            age=req.age if req.age is not None else (ext.age if ext else None),
            timestamps=CaseTimestamps(call=iso(now)),
            **{k: getattr(req, k) for k in ROUTING_OPTION_FIELDS},
        )
        case.decision = _decide(case, "dispatch", now)
        if case.decision is not None:
            case.target_hospital_id = case.decision.recommended_hospital_id   # preliminary
        store.put(case)
        snapshot = case.model_copy(deep=True)
    ledger.record(snapshot.id, "alarm", {"call": snapshot.timestamps.call,
                                         "lat": snapshot.location.lat, "lng": snapshot.location.lng})
    logger.info("case %s created", snapshot.id)
    await hub.publish(Broadcast.for_case("case.created", snapshot))
    return snapshot


async def dispatch_case(case_id: str, unit_id: str) -> Case:
    unit_id = unit_id.strip()
    if not unit_id:
        raise InvalidRequest("unit_id is empty")
    async with store.lock:
        case = _require_open(case_id)
        previous = case.unit_id
        case.unit_id = unit_id
        case.timestamps.dispatched = iso(_now())
        _advance(case, "dispatched")
        snapshot = case.model_copy(deep=True)
    logger.info("case %s dispatched", case_id)
    # The previously assigned unit (re-dispatch) also learns the case moved away from it.
    await hub.publish(Broadcast.for_case("case.dispatched", snapshot,
                                         unit_ids={previous} if previous and previous != unit_id else set()))
    return snapshot


async def record_race(case_id: str, req: RaceRequest) -> Case:
    now = _now()
    async with store.lock:
        case = _require_open(case_id)
        case.race_items = req.items
        case.race_score = req.items.total
        if req.lkw_iso is not None:
            case.lkw_iso = _normalise_iso(req.lkw_iso)
        if req.anticoagulants is not None:
            case.anticoagulants = req.anticoagulants
        for k in ROUTING_OPTION_FIELDS:
            if getattr(req, k) is not None:
                setattr(case, k, getattr(req, k))
        case.decision = _decide(case, "scene", now)
        if case.decision is not None:
            case.target_hospital_id = case.decision.recommended_hospital_id
        if case.timestamps.on_scene is None:
            case.timestamps.on_scene = iso(now)
        _advance(case, "on_scene")
        snapshot = case.model_copy(deep=True)
    _record_routing(case_id, snapshot, now)
    logger.info("case %s RACE recorded, re-decided", case_id)
    await hub.publish(Broadcast.for_case("case.updated", snapshot))
    return snapshot


async def update_case(case_id: str, req: UpdateCaseRequest) -> Case:
    """Correct LKW / anticoagulants / age / location / routing options and re-decide. Only fields present in the
    body change; an explicit null resets a fact to unknown (a routing option to the server default). Never touches
    prealert_hospital_id (re-send the pre-alert)."""
    fields = req.model_fields_set
    if not fields:
        raise InvalidRequest("nothing to update: send at least one of lkw_iso, anticoagulants, age, location, "
                             + ", ".join(ROUTING_OPTION_FIELDS))
    if "location" in fields and req.location is None:
        raise InvalidRequest("location cannot be null")
    now = _now()
    lkw = _normalise_iso(req.lkw_iso) if req.lkw_iso else None
    async with store.lock:
        case = _require_open(case_id)
        if "lkw_iso" in fields:
            case.lkw_iso = lkw
        if "anticoagulants" in fields:
            case.anticoagulants = req.anticoagulants
        if "age" in fields:
            case.age = req.age
        if "location" in fields:
            case.location = req.location
        for k in ROUTING_OPTION_FIELDS:
            if k in fields:
                setattr(case, k, getattr(req, k))
        case.decision = _decide(case, "scene" if _scene_phase(case) else "dispatch", now)
        if case.decision is not None:
            case.target_hospital_id = case.decision.recommended_hospital_id
        snapshot = case.model_copy(deep=True)
    _record_routing(case_id, snapshot, now)
    logger.info("case %s updated (%s), re-decided", case_id, ",".join(sorted(fields)))
    await hub.publish(Broadcast.for_case("case.updated", snapshot))
    return snapshot


async def send_prealert(case_id: str, hospital_id: str | None = None) -> RelayRecord:
    """Seal the minimised payload for one hospital; any earlier rows of the case are erased (reroute)."""
    now = _now()
    relay = get_relay_store()
    async with store.lock:
        case = _require_open(case_id)
        target = hospital_id or case.target_hospital_id
        if not target:
            raise CaseConflict("no target hospital yet: record RACE first or pass hospital_id")
        public_key = keys.get_public_key_b64(target)
        if public_key is None:
            raise InvalidRequest(f"no public key for hospital {target!r} (run scripts/gen_keys.py)")
        ciphertext = seal_for(public_key, build_prealert_payload(case, target, now))
        case.target_hospital_id = target
        case.prealert_hospital_id = target
        case.timestamps.prealert = iso(now)
        old_rows = await relay.delete_case(case_id)
        digest = ledger.record(case_id, "prealert", {
            "at": iso(now), "hospital": target,
            "ciphertext_sha256": hashlib.sha256(ciphertext.encode("ascii")).hexdigest(),
        })
        record = RelayRecord(case_id=case_id, target_hospital_id=target, ciphertext_b64=ciphertext,
                             created_at=iso(now), expires_at=iso(expiry_for(now)), digest=digest)
        await relay.put(record)
        snapshot = case.model_copy(deep=True)
    logger.info("case %s pre-alert sealed (%d old row(s) replaced)", case_id, len(old_rows))
    for old in old_rows:
        await hub.publish(Broadcast.for_case("prealert.deleted", snapshot, record=old, extra={"reason": "reroute"}))
    await hub.publish(Broadcast.for_case("prealert.new", snapshot, record=record))
    return record


async def _apply_status(case_id: str, event: str, at_raw: str | None,
                        hospital_id: str | None = None) -> tuple[Case, str, str | None]:
    """Shared by the crew and hospital status endpoints: timestamp, forward-only status, ledger digest and
    the status.changed broadcast. With `hospital_id`, only the pre-alerted hospital may report (else Forbidden).
    Returns (snapshot, normalised at, ledger digest or None)."""
    now = _now()
    at = _normalise_iso(at_raw) if at_raw else iso(now)
    async with store.lock:
        case = _require_open(case_id)
        if hospital_id is not None and (case.prealert_hospital_id is None or case.prealert_hospital_id != hospital_id):
            raise Forbidden(f"hospital {hospital_id!r} was not pre-alerted for case {case_id}")
        if event in EVENT_TIMESTAMP:
            setattr(case.timestamps, event, at)
        _advance(case, EVENT_STATUS[event])
        hospitals = await _hospitals_alerted(case)
        snapshot = case.model_copy(deep=True)
    digest = ledger.record(case_id, EVENT_LEDGER[event], {"at": at}) if event in EVENT_LEDGER else None
    logger.info("case %s status event %s%s", case_id, event, " (hospital)" if hospital_id else "")
    await hub.publish(Broadcast.for_case("status.changed", snapshot, status={"event": event, "at": at},
                                         status_hospital_ids=hospitals))
    return snapshot, at, digest


async def update_status(case_id: str, req: StatusRequest) -> Case:
    """Crew / dispatch status event; returns the full Case (they may see it)."""
    snapshot, _, _ = await _apply_status(case_id, req.event, req.at)
    return snapshot


async def hospital_status(case_id: str, req: HospitalStatusRequest) -> HospitalStatusResponse:
    """Hospital milestone (arrived/needle/groin). Minimal response: no case data reaches the hospital browser."""
    _, at, digest = await _apply_status(case_id, req.event, req.at, hospital_id=req.hospital_id)
    assert digest is not None          # arrived/needle/groin are all ledger events
    return HospitalStatusResponse(case_id=case_id, event=req.event, at=at, digest=digest)


async def erase_case(case_id: str) -> dict:
    """GDPR Art. 17 erasure: case, relay ciphertext rows and digest salts. Idempotent."""
    relay = get_relay_store()
    async with store.lock:
        case = store.pop(case_id)
        rows = await relay.delete_case(case_id)
        salts = ledger.erase(case_id)
    erased = {"case": case is not None, "relay_rows": len(rows), "salts": salts}
    logger.info("case %s erased (%s)", case_id, erased)
    units = frozenset({case.unit_id}) if case is not None and case.unit_id else frozenset()
    for row in rows:
        await hub.publish(Broadcast(type="prealert.deleted", case_id=case_id, unit_ids=units,
                                    record=row.model_dump(mode="json"), extra={"reason": "erasure"}))
    await hub.publish(Broadcast(type="case.deleted", case_id=case_id, unit_ids=units, extra={"erased": erased}))
    return {"deleted": True, "case_id": case_id, "erased": erased}


def reset_state() -> None:
    """Tests only: wipe cases, relay rows, ledger and sockets."""
    store.clear()
    ledger.clear()
    relay = get_relay_store()
    if hasattr(relay, "clear"):
        relay.clear()
    hub.clear()
