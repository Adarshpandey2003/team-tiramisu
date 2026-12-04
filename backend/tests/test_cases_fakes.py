"""Shared fakes/fixtures for the cases, privacy and websocket tests (no tests in here).

Import with:  from test_cases_fakes import client, fake_routing, hospital_keys  # noqa: F401
"""
import base64
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from nacl.public import PrivateKey

from app.api import cases as cases_api
from app.api import prealerts as prealerts_api
from app.api import ws as ws_api
from app.cases import service
from app.privacy import keys
from app.routing import service as routing_service
from app.routing.models import Decision, DecideRequest, StrategyResult

SU, TC, OTHER = "WR", "UKMD", "BGH"       # stroke unit, thrombectomy centre, an uninvolved hospital


def make_decision(req: DecideRequest) -> Decision:
    """Deterministic stand-in for the routing engine: RACE >= 5 -> mothership to TC, else drip-and-ship."""
    lvo = req.race is not None and req.race >= 5
    offset = 32 if req.phase == "dispatch" else 0
    drip = StrategyResult(key="drip_and_ship", label=f"Drip-and-ship via {SU}", first_hospital_id=SU,
                          thrombectomy_hospital_id=TC, drive_to_first_min=25 + offset, transfer_drive_min=55,
                          needle_min=55 + offset, groin_min=220 + offset)
    mother = StrategyResult(key="mothership", label=f"Direct to {TC}", first_hospital_id=TC,
                            thrombectomy_hospital_id=TC, drive_to_first_min=50 + offset,
                            needle_min=80 + offset, groin_min=110 + offset)
    rec = mother if lvo else drip
    return Decision(recommended=rec.key, recommended_hospital_id=rec.first_hospital_id, lvo_suspected=lvo,
                    lysis_possible=True, nearest_stroke_unit_id=SU, nearest_thrombectomy_id=TC,
                    strategies=[drip, mother], baseline_hospital_id=SU,
                    minutes_saved_groin=110.0 if lvo else 0.0, minutes_saved_needle=-25.0 if lvo else 0.0,
                    explanation=["fake decision for tests"], constants_version="test", routing_provider="fake")


@pytest.fixture
def fake_routing(monkeypatch):
    """Replace routing.decide with the fake; returns the list of DecideRequests it received."""
    calls: list[DecideRequest] = []

    def decide(req: DecideRequest) -> Decision:
        calls.append(req)
        return make_decision(req)

    monkeypatch.setattr(routing_service, "decide", decide)
    monkeypatch.setattr(routing_service, "drive_minutes", fake_drive_minutes)
    return calls


FAKE_DRIVE_MIN = {SU: 25.0, TC: 50.0, OTHER: 70.0}


def fake_drive_minutes(lat: float, lng: float, hospital_id: str) -> float | None:
    """Stand-in for routing.drive_minutes (ETA of a manual reroute outside the strategies)."""
    return FAKE_DRIVE_MIN.get(hospital_id)


@pytest.fixture
def hospital_keys(tmp_path, monkeypatch) -> dict[str, str]:
    """Fresh keypairs for SU/TC/OTHER in a temp pubkeys file. Returns {hospital_id: secret_key_b64}."""
    secrets_b64, pubkeys = {}, {}
    for hospital_id in (SU, TC, OTHER):
        sk = PrivateKey.generate()
        secrets_b64[hospital_id] = base64.b64encode(bytes(sk)).decode()
        pubkeys[hospital_id] = base64.b64encode(bytes(sk.public_key)).decode()
    path = tmp_path / "hospital_pubkeys.json"
    path.write_text(json.dumps(pubkeys), encoding="utf-8")
    monkeypatch.setattr(keys, "PUBKEYS_FILE", path)
    return secrets_b64


@pytest.fixture
def client(hospital_keys):
    """App with only the cases/prealerts/ws routers (isolated from other slices), fresh state."""
    app = FastAPI()
    app.include_router(cases_api.router, prefix="/api/cases")
    app.include_router(prealerts_api.router, prefix="/api/prealerts")
    app.include_router(ws_api.router)
    service.reset_state()
    with TestClient(app) as c:     # one event loop for HTTP + websockets (hub broadcasts across both)
        yield c
    service.reset_state()


CREATE_BODY = {
    "location": {"lat": 52.85, "lng": 11.15, "text": "Salzwedel"},
    "address_text": "Musterweg 1, 29410 Salzwedel",
    "callback_number": "+49 3901 000000",
    "extraction": {"stroke_signs": {"face": True, "arm": True}, "age": 74, "anticoagulants": False},
    "lkw_iso": "2026-12-04T09:00:00Z",
}

RACE_7 = {"items": {"facial_palsy": 2, "arm_motor": 2, "leg_motor": 1, "head_gaze_deviation": 1,
                    "aphasia_or_agnosia": 1, "hemiparesis_side": "right"}}
RACE_2 = {"items": {"facial_palsy": 1, "arm_motor": 1}}
