"""Case flow carries the optional routing options (helicopter_available, time_profile, decision_mode, response_min)
so the live demo can reproduce the handout SHOW cases. Backward compatible: omitted = server defaults."""
import json

import pytest

from app.privacy.seal import open_sealed
from app.settings import settings
from test_cases_fakes import CREATE_BODY, RACE_7, TC, client, fake_routing, hospital_keys  # noqa: F401

OPTS = {"helicopter_available": True, "time_profile": "target", "decision_mode": "expected", "response_min": 14}


def create(client, **extra) -> dict:
    resp = client.post("/api/cases", json={**CREATE_BODY, **extra})
    assert resp.status_code == 200, resp.text
    return resp.json()


def opts_of(req) -> dict:
    return {"helicopter_available": req.helicopter_available, "time_profile": req.profile,
            "decision_mode": req.decision_mode, "response_min": req.response_min}


def test_defaults_are_backward_compatible(client, fake_routing):
    case = create(client)
    assert {k: case[k] for k in OPTS} == {"helicopter_available": None, "time_profile": None,
                                          "decision_mode": None, "response_min": None}
    assert opts_of(fake_routing[-1]) == {"helicopter_available": False, "time_profile": None,
                                         "decision_mode": None, "response_min": None}


def test_create_stores_and_passes_options(client, fake_routing):
    case = create(client, **OPTS)
    assert {k: case[k] for k in OPTS} == OPTS
    req = fake_routing[-1]
    assert req.phase == "dispatch" and opts_of(req) == OPTS
    assert client.get(f"/api/cases/{case['id']}").json()["time_profile"] == "target"


def test_race_keeps_or_replaces_options(client, fake_routing):
    case_id = create(client, **OPTS)["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    assert fake_routing[-1].phase == "scene" and opts_of(fake_routing[-1]) == OPTS      # kept
    case = client.post(f"/api/cases/{case_id}/race", json={**RACE_7, "helicopter_available": False,
                                                           "decision_mode": "rule"}).json()
    assert case["helicopter_available"] is False and case["decision_mode"] == "rule"
    assert case["time_profile"] == "target" and case["response_min"] == 14              # not sent -> unchanged
    assert fake_routing[-1].helicopter_available is False and fake_routing[-1].decision_mode == "rule"


def test_patch_sets_and_resets_options(client, fake_routing):
    case_id = create(client)["id"]
    case = client.patch(f"/api/cases/{case_id}", json={"helicopter_available": True, "time_profile": "realistic"}).json()
    assert case["helicopter_available"] is True and case["time_profile"] == "realistic"
    assert fake_routing[-1].helicopter_available is True and fake_routing[-1].profile == "realistic"
    case = client.patch(f"/api/cases/{case_id}", json={"time_profile": None}).json()     # explicit null -> default
    assert case["time_profile"] is None and case["helicopter_available"] is True
    assert fake_routing[-1].profile is None and fake_routing[-1].helicopter_available is True


@pytest.mark.parametrize("body", [{"time_profile": "fast"}, {"decision_mode": "oracle"}, {"response_min": -1}])
def test_invalid_options_are_rejected(client, fake_routing, body):
    assert client.post("/api/cases", json={**CREATE_BODY, **body}).status_code == 422
    case_id = create(client)["id"]
    assert client.patch(f"/api/cases/{case_id}", json=body).status_code == 422


def test_options_never_reach_the_prealert(client, fake_routing, hospital_keys):
    case_id = create(client, **OPTS)["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    record = client.post(f"/api/cases/{case_id}/prealert", json={}).json()
    payload = json.loads(open_sealed(record["ciphertext_b64"], hospital_keys[TC]))
    assert not set(OPTS) & set(payload)


def test_real_engine_reproduces_show01_helicopter_choice(client, monkeypatch):
    """With the real engine (matrix), a RACE 7 case at the SHOW-01 location flies direct to KMD with the helicopter
    and stays at Gardelegen ground-only in rule mode, as in docs/scenario-numbers.md."""
    monkeypatch.setattr(settings, "routing_provider", "matrix")
    monkeypatch.setattr(settings, "include_extension_hospitals", False)
    body = {**CREATE_BODY, "location": {"lat": 52.8712, "lng": 11.0874, "text": "SHOW-01"}, "lkw_iso": None}
    ids = {}
    for heli in (True, False):
        case_id = client.post("/api/cases", json={**body, "helicopter_available": heli,
                                                  "time_profile": "realistic", "decision_mode": "rule"}).json()["id"]
        ids[heli] = client.post(f"/api/cases/{case_id}/race", json=RACE_7).json()
    assert ids[True]["decision"]["recommended_hospital_id"] == "KMD"
    assert ids[True]["decision"]["recommended_transport_mode"] == "air"
    assert ids[True]["decision"]["time_profile"] == "realistic"
    assert ids[False]["decision"]["helicopter_available"] is False
    assert ids[False]["decision"]["recommended_hospital_id"] == "GA"        # 39 min needle delay > 30 min cap
