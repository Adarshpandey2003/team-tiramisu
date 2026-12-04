"""CONTRACT — case lifecycle + realtime + pre-alert models. Mirrored in frontend/src/api/types.ts."""
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.routing.models import Decision
from app.triage.schema import RaceItems, TriageExtraction

CaseStatus = Literal["new", "dispatched", "on_scene", "transporting", "arrived", "treated", "closed"]
Role = Literal["dispatch", "ambulance", "hospital", "region"]
TimeProfile = Literal["target", "realistic"]
DecisionMode = Literal["rule", "expected"]


class RoutingOptions(BaseModel):
    """Optional, additive (2026-12-04): per-case routing inputs so the live demo can reproduce the handout SHOW cases.
    All default to null = server default (no helicopter, TIME_PROFILE, DECISION_MODE, profile response time).
    Passed to routing.decide as DecideRequest.helicopter_available / profile / decision_mode / response_min."""
    helicopter_available: bool | None = None   # daylight, no fog/snow, helicopter free
    time_profile: TimeProfile | None = None
    decision_mode: DecisionMode | None = None
    response_min: float | None = Field(default=None, ge=0)   # call -> ambulance on scene (dispatch phase only)


class Location(BaseModel):
    lat: float
    lng: float
    text: str | None = None


class CaseTimestamps(BaseModel):
    call: str                        # ISO-8601 UTC
    dispatched: str | None = None
    on_scene: str | None = None
    prealert: str | None = None
    arrived: str | None = None
    needle: str | None = None
    groin: str | None = None


class Case(RoutingOptions):
    """In-memory case. Address/callback are visible to dispatch + ambulance only, NEVER in the pre-alert."""
    id: str                                   # "TIB-XXXXXX", random, not guessable
    status: CaseStatus = "new"
    location: Location
    address_text: str | None = None
    callback_number: str | None = None
    extraction: TriageExtraction | None = None
    lkw_iso: str | None = None
    anticoagulants: bool | None = None
    age: int | None = None
    race_items: RaceItems | None = None
    race_score: int | None = None
    unit_id: str | None = None
    decision: Decision | None = None
    target_hospital_id: str | None = None     # current recommendation (follows every re-decide)
    prealert_hospital_id: str | None = None   # hospital the pre-alert was sealed for; only set by (re)pre-alert
    timestamps: CaseTimestamps


class CreateCaseRequest(RoutingOptions):
    location: Location
    address_text: str | None = None
    callback_number: str | None = None
    extraction: TriageExtraction | None = None
    lkw_iso: str | None = None
    anticoagulants: bool | None = None
    age: int | None = None


class DispatchRequest(BaseModel):
    unit_id: str


class RaceRequest(RoutingOptions):
    """Routing options sent here (non-null) replace the case's stored values; omitted/null = unchanged."""
    items: RaceItems
    lkw_iso: str | None = None
    anticoagulants: bool | None = None


class UpdateCaseRequest(RoutingOptions):
    """PATCH /api/cases/{id}: correct the patient facts. Omitted field = unchanged, explicit null = unknown
    (location cannot be null). Uses model_fields_set to tell the two apart. The routing options follow the same
    rule (explicit null = back to the server default)."""
    lkw_iso: str | None = None
    anticoagulants: bool | None = None
    age: int | None = Field(default=None, ge=0, le=130)
    location: Location | None = None


class PrealertRequest(BaseModel):
    hospital_id: str | None = None     # default: decision.recommended_hospital_id


class StatusRequest(BaseModel):
    event: Literal["on_scene", "transporting", "arrived", "needle", "groin", "closed"]
    at: str | None = None              # ISO; default now


class HospitalStatusRequest(BaseModel):
    """POST /api/prealerts/{case_id}/status — the receiving hospital reports in-hospital milestones."""
    hospital_id: str
    event: Literal["arrived", "needle", "groin"]
    at: str | None = None              # ISO; default now


class HospitalStatusResponse(BaseModel):
    """Minimal acknowledgement for the hospital browser: no address, callback or other case data."""
    case_id: str
    event: Literal["arrived", "needle", "groin"]
    at: str
    digest: str                        # ledger digest of this milestone


class PrealertPayload(BaseModel):
    """Minimised content that gets sealed for the target hospital. No name, address, phone, exact position."""
    case_id: str
    race: int | None
    lvo_suspected: bool
    last_known_well: str | None
    anticoagulants: bool | None
    age_band: str | None = None        # always null since 2026-12-04 (privacy by design; kept for compatibility)
    eta_iso: str | None
    strategy: str
    unit_id: str | None


class RelayRecord(BaseModel):
    """What the relay store holds: ciphertext only. Erasable."""
    case_id: str
    target_hospital_id: str
    ciphertext_b64: str                # crypto_box_seal(json(PrealertPayload), hospital_pubkey)
    created_at: str
    expires_at: str
    digest: str | None = None          # sha256(salt || canonical_json) — salt stays off-chain


class WsEvent(BaseModel):
    type: Literal["case.created", "case.dispatched", "case.updated", "prealert.new",
                  "prealert.deleted", "status.changed", "case.deleted", "hello"]
    case_id: str | None = None
    data: dict[str, Any] = Field(default_factory=dict)
    ts: str
