"""CONTRACT — case lifecycle + realtime + pre-alert models. Mirrored in frontend/src/api/types.ts."""
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.routing.models import Decision
from app.triage.schema import RaceItems, TriageExtraction

CaseStatus = Literal["new", "dispatched", "on_scene", "transporting", "arrived", "treated", "closed"]
Role = Literal["dispatch", "ambulance", "hospital", "region"]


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


class Case(BaseModel):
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


class CreateCaseRequest(BaseModel):
    location: Location
    address_text: str | None = None
    callback_number: str | None = None
    extraction: TriageExtraction | None = None
    lkw_iso: str | None = None
    anticoagulants: bool | None = None
    age: int | None = None


class DispatchRequest(BaseModel):
    unit_id: str


class RaceRequest(BaseModel):
    items: RaceItems
    lkw_iso: str | None = None
    anticoagulants: bool | None = None


class UpdateCaseRequest(BaseModel):
    """PATCH /api/cases/{id}: correct the patient facts. Omitted field = unchanged, explicit null = unknown
    (location cannot be null). Uses model_fields_set to tell the two apart."""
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
    age_band: str | None               # "70-79"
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
