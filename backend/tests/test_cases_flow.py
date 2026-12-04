"""End-to-end case lifecycle over HTTP with a fake routing engine."""
import json
from datetime import datetime, timedelta, timezone

import pytest

from app.cases import service
from app.privacy.digest import ledger
from app.privacy.relay import parse_iso
from app.privacy.seal import open_sealed
from app.routing import service as routing_service
from test_cases_fakes import CREATE_BODY, RACE_2, RACE_7, SU, TC, OTHER, client, fake_routing, hospital_keys  # noqa: F401


def create(client) -> dict:
    resp = client.post("/api/cases", json=CREATE_BODY)
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_create_decides_in_dispatch_phase(client, fake_routing):
    case = create(client)
    assert case["id"].startswith("TIB-") and case["status"] == "new"
    assert case["age"] == 74 and case["anticoagulants"] is False          # taken from the extraction
    assert case["decision"]["recommended"] == "drip_and_ship"             # race unknown
    assert case["target_hospital_id"] == SU
    req = fake_routing[-1]
    assert req.phase == "dispatch" and req.race is None and req.anticoagulants is False
    expected = (datetime.now(timezone.utc) - parse_iso(CREATE_BODY["lkw_iso"])).total_seconds() / 60
    assert req.lkw_minutes_ago == pytest.approx(max(0.0, expected), abs=1.0)
    assert client.get(f"/api/cases/{case['id']}").json() == case
    assert [c["id"] for c in client.get("/api/cases").json()] == [case["id"]]


def test_full_flow_dispatch_race_prealert_status(client, fake_routing, hospital_keys):
    case_id = create(client)["id"]

    case = client.post(f"/api/cases/{case_id}/dispatch", json={"unit_id": "RTW-SAW-1"}).json()
    assert case["status"] == "dispatched" and case["unit_id"] == "RTW-SAW-1" and case["timestamps"]["dispatched"]

    case = client.post(f"/api/cases/{case_id}/race", json=RACE_7).json()
    assert case["race_score"] == 7 and case["status"] == "on_scene" and case["timestamps"]["on_scene"]
    assert fake_routing[-1].phase == "scene" and fake_routing[-1].race == 7
    assert case["decision"]["recommended"] == "mothership" and case["target_hospital_id"] == TC

    record = client.post(f"/api/cases/{case_id}/prealert", json={}).json()
    assert record["target_hospital_id"] == TC and record["digest"]
    assert parse_iso(record["expires_at"]) - parse_iso(record["created_at"]) == timedelta(minutes=240)
    payload = json.loads(open_sealed(record["ciphertext_b64"], hospital_keys[TC]))
    assert payload == {
        "case_id": case_id, "race": 7, "lvo_suspected": True, "last_known_well": "2026-12-04T09:00:00Z",
        "anticoagulants": False, "age_band": "70-79", "eta_iso": payload["eta_iso"], "strategy": "mothership",
        "unit_id": "RTW-SAW-1",
    }
    eta_min = (parse_iso(payload["eta_iso"]) - parse_iso(record["created_at"])).total_seconds() / 60
    assert eta_min == pytest.approx(50)                         # mothership drive time (scene phase)
    plaintext = open_sealed(record["ciphertext_b64"], hospital_keys[TC]).decode()
    for secret in ("Musterweg", "3901", "52.85", "11.15", "Salzwedel"):
        assert secret not in plaintext                          # minimised: no address/phone/coordinates

    case = client.get(f"/api/cases/{case_id}").json()
    assert case["timestamps"]["prealert"] == record["created_at"]

    for event, status in [("transporting", "transporting"), ("arrived", "arrived"), ("groin", "treated"),
                          ("needle", "treated"), ("closed", "closed")]:
        case = client.post(f"/api/cases/{case_id}/status", json={"event": event, "at": "2026-12-04T10:30:00+00:00"}).json()
        assert case["status"] == status
    assert case["timestamps"]["arrived"] == case["timestamps"]["needle"] == case["timestamps"]["groin"] == "2026-12-04T10:30:00Z"
    assert client.post(f"/api/cases/{case_id}/status", json={"event": "arrived"}).status_code == 409
    assert client.post(f"/api/cases/{case_id}/race", json=RACE_7).status_code == 409

    events = [e["event"] for e in client.get("/api/prealerts/ledger").json()]
    assert events == ["alarm", "routing", "prealert", "arrival", "groin", "needle"]


def test_low_race_routes_to_stroke_unit(client, fake_routing):
    case_id = create(client)["id"]
    case = client.post(f"/api/cases/{case_id}/race", json=RACE_2).json()
    assert case["race_score"] == 2 and case["decision"]["lvo_suspected"] is False
    assert case["target_hospital_id"] == SU


def test_reroute_replaces_old_relay_row(client, fake_routing, hospital_keys):
    case_id = create(client)["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    first = client.post(f"/api/cases/{case_id}/prealert", json={}).json()
    second = client.post(f"/api/cases/{case_id}/prealert", json={"hospital_id": OTHER}).json()
    assert first["target_hospital_id"] == TC and second["target_hospital_id"] == OTHER
    rows = client.get("/api/prealerts").json()
    assert [r["target_hospital_id"] for r in rows] == [OTHER]
    assert client.get("/api/prealerts", params={"hospital_id": TC}).json() == []
    payload = json.loads(open_sealed(second["ciphertext_b64"], hospital_keys[OTHER]))
    assert payload["strategy"] == "manual"                                  # not one of the strategies
    eta_min = (parse_iso(payload["eta_iso"]) - parse_iso(second["created_at"])).total_seconds() / 60
    assert eta_min == pytest.approx(70)                    # ETA from routing.drive_minutes, not the decision
    assert client.get(f"/api/cases/{case_id}").json()["target_hospital_id"] == OTHER


def test_prealert_errors(client, monkeypatch):
    monkeypatch.setattr(routing_service, "decide", not_implemented)
    case_id = create(client)["id"]
    assert client.post(f"/api/cases/{case_id}/prealert", json={}).status_code == 409     # no target yet
    assert client.post(f"/api/cases/{case_id}/prealert", json={"hospital_id": "NOPE"}).status_code == 422
    assert client.post("/api/cases/TIB-ZZZZZZ/prealert", json={}).status_code == 404
    assert client.post(f"/api/cases/{case_id}/status", json={"event": "arrived", "at": "yesterday"}).status_code == 422
    assert client.post(f"/api/cases/{case_id}/dispatch", json={"unit_id": "  "}).status_code == 422


def not_implemented(req):
    raise NotImplementedError


def test_routing_unavailable_keeps_decision_none(client, hospital_keys, monkeypatch):
    monkeypatch.setattr(routing_service, "decide", not_implemented)     # the contract stub's behaviour
    case = create(client)
    assert case["decision"] is None and case["target_hospital_id"] is None
    case = client.post(f"/api/cases/{case['id']}/race", json=RACE_7).json()
    assert case["race_score"] == 7 and case["decision"] is None
    record = client.post(f"/api/cases/{case['id']}/prealert", json={"hospital_id": TC}).json()
    payload = json.loads(open_sealed(record["ciphertext_b64"], hospital_keys[TC]))
    assert payload["lvo_suspected"] is True and payload["strategy"] == "unknown"


def test_erasure_removes_case_relay_rows_and_salts(client, fake_routing):
    case_id = create(client)["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    client.post(f"/api/cases/{case_id}/prealert", json={})
    client.post(f"/api/cases/{case_id}/status", json={"event": "arrived"})
    other_id = create(client)["id"]
    ledger_before = client.get("/api/prealerts/ledger").json()
    assert len(ledger.salts_for(case_id)) == 4

    resp = client.delete(f"/api/cases/{case_id}").json()
    assert resp == {"deleted": True, "case_id": case_id, "erased": {"case": True, "relay_rows": 1, "salts": 4}}
    assert client.get(f"/api/cases/{case_id}").status_code == 404
    assert client.get("/api/prealerts").json() == []
    assert ledger.salts_for(case_id) == [] and len(ledger.salts_for(other_id)) == 1
    # Digests stay public (now unlinkable); the other case is untouched.
    assert client.get("/api/prealerts/ledger").json() == ledger_before
    assert [c["id"] for c in client.get("/api/cases").json()] == [other_id]
    # Idempotent.
    again = client.delete(f"/api/cases/{case_id}").json()
    assert again["erased"] == {"case": False, "relay_rows": 0, "salts": 0}


def test_age_band_and_minutes_since():
    assert [service.age_band(a) for a in (None, 5, 70, 79, 80, 95)] == [None, "0-9", "70-79", "70-79", "80-89", "90+"]
    now = datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc)
    assert service.minutes_since("2026-12-04T09:00:00Z", now) == 60
    assert service.minutes_since("2026-12-04T09:00:00", now) == 60        # naive -> UTC
    assert service.minutes_since("2026-12-04T11:00:00Z", now) == 0         # future clamps to 0
    assert service.minutes_since("vor einer Stunde", now) is None
    assert service.minutes_since(None, now) is None
