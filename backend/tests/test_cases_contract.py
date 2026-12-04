"""Contract & privacy fixes: unit-filtered case list, PATCH corrections, prealert_hospital_id,
minimal hospital status endpoint, drive-time ETA for manual reroutes."""
import json

import pytest

from app.cases import service
from app.privacy.digest import ledger
from app.privacy.relay import parse_iso
from app.privacy.seal import open_sealed
from app.routing import service as routing_service
from app.routing.config import TimeConstants
from app.settings import settings
from test_cases_fakes import CREATE_BODY, RACE_2, RACE_7, OTHER, SU, TC, client, fake_routing, hospital_keys  # noqa: F401


def create(client, **overrides) -> dict:
    resp = client.post("/api/cases", json={**CREATE_BODY, **overrides})
    assert resp.status_code == 200, resp.text
    return resp.json()


def prealerted(client, unit_id: str = "RTW-A") -> str:
    """Case dispatched to `unit_id`, RACE 7 (-> mothership to TC), pre-alert sealed for TC."""
    case_id = create(client)["id"]
    client.post(f"/api/cases/{case_id}/dispatch", json={"unit_id": unit_id})
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    assert client.post(f"/api/cases/{case_id}/prealert", json={}).status_code == 200
    return case_id


# --------------------------------------------------------------------------- 1. GET /api/cases?unit_id=

def test_list_cases_filtered_by_unit(client, fake_routing):
    a = create(client)["id"]
    b = create(client)["id"]
    unassigned = create(client)["id"]
    client.post(f"/api/cases/{a}/dispatch", json={"unit_id": "RTW-A"})
    client.post(f"/api/cases/{b}/dispatch", json={"unit_id": "RTW-B"})

    assert {c["id"] for c in client.get("/api/cases").json()} == {a, b, unassigned}     # dispatch view
    mine = client.get("/api/cases", params={"unit_id": "RTW-A"}).json()
    assert [c["id"] for c in mine] == [a]
    assert mine[0]["address_text"] == CREATE_BODY["address_text"]                       # crew sees its own
    assert client.get("/api/cases", params={"unit_id": "RTW-NONE"}).json() == []

    client.post(f"/api/cases/{a}/dispatch", json={"unit_id": "RTW-B"})                   # re-dispatch
    assert client.get("/api/cases", params={"unit_id": "RTW-A"}).json() == []
    assert {c["id"] for c in client.get("/api/cases", params={"unit_id": "RTW-B"}).json()} == {a, b}


# --------------------------------------------------------------------------- 2. PATCH /api/cases/{id}

def test_patch_resets_anticoagulants_and_corrects_lkw_in_dispatch_phase(client, fake_routing):
    case = create(client)
    assert case["anticoagulants"] is False and case["age"] == 74
    ledger_len = len(client.get("/api/prealerts/ledger").json())

    resp = client.patch(f"/api/cases/{case['id']}", json={"anticoagulants": None})
    assert resp.status_code == 200, resp.text
    case = resp.json()
    assert case["anticoagulants"] is None                                # explicit null = unknown
    assert case["age"] == 74 and case["lkw_iso"] == CREATE_BODY["lkw_iso"]  # omitted = unchanged
    req = fake_routing[-1]
    assert req.phase == "dispatch" and req.anticoagulants is None        # no RACE, not on scene

    case = client.patch(f"/api/cases/{case['id']}",
                        json={"lkw_iso": "2026-12-04T09:30:00+00:00", "age": 81}).json()
    assert case["lkw_iso"] == "2026-12-04T09:30:00Z" and case["age"] == 81
    assert case["status"] == "new" and case["timestamps"]["on_scene"] is None   # a correction is not a status
    case = client.patch(f"/api/cases/{case['id']}", json={"lkw_iso": None, "age": None}).json()
    assert case["lkw_iso"] is None and case["age"] is None and fake_routing[-1].lkw_minutes_ago is None

    events = [e["event"] for e in client.get("/api/prealerts/ledger").json()]
    assert events[ledger_len:] == ["routing", "routing", "routing"]      # every correction is ledgered


def test_patch_after_race_redecides_in_scene_phase(client, fake_routing):
    case_id = create(client)["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    case = client.patch(f"/api/cases/{case_id}",
                        json={"location": {"lat": 52.6, "lng": 11.86, "text": "Stendal"}}).json()
    req = fake_routing[-1]
    assert req.phase == "scene" and req.race == 7 and (req.lat, req.lng) == (52.6, 11.86)
    assert case["location"]["text"] == "Stendal" and case["decision"]["recommended"] == "mothership"
    assert case["target_hospital_id"] == TC and case["race_items"] is not None


def test_patch_on_scene_without_race_uses_scene_phase(client, fake_routing):
    case_id = create(client)["id"]
    client.post(f"/api/cases/{case_id}/status", json={"event": "on_scene"})
    client.patch(f"/api/cases/{case_id}", json={"anticoagulants": True})
    assert fake_routing[-1].phase == "scene" and fake_routing[-1].race is None


def test_patch_errors(client, fake_routing):
    case_id = create(client)["id"]
    assert client.patch(f"/api/cases/{case_id}", json={}).status_code == 422                 # nothing to do
    assert client.patch(f"/api/cases/{case_id}", json={"location": None}).status_code == 422
    assert client.patch(f"/api/cases/{case_id}", json={"lkw_iso": "vor 1 Stunde"}).status_code == 422
    assert client.patch(f"/api/cases/{case_id}", json={"age": -3}).status_code == 422
    assert client.patch("/api/cases/TIB-ZZZZZZ", json={"age": 70}).status_code == 404
    client.post(f"/api/cases/{case_id}/status", json={"event": "closed"})
    assert client.patch(f"/api/cases/{case_id}", json={"age": 70}).status_code == 409


def test_patch_emits_case_updated_to_dispatch_and_own_unit_only(client, fake_routing):
    case_id = create(client)["id"]
    client.post(f"/api/cases/{case_id}/dispatch", json={"unit_id": "RTW-A"})
    with client.websocket_connect("/ws/dispatch/main") as disp, \
            client.websocket_connect("/ws/ambulance/RTW-A") as amb_a, \
            client.websocket_connect("/ws/ambulance/RTW-B") as amb_b, \
            client.websocket_connect(f"/ws/hospital/{TC}") as hosp:
        for ws in (disp, amb_a, amb_b, hosp):
            assert ws.receive_json()["type"] == "hello"
        client.patch(f"/api/cases/{case_id}", json={"anticoagulants": None})
        for ws in (disp, amb_a):
            msg = ws.receive_json()
            assert msg["type"] == "case.updated" and msg["data"]["case"]["anticoagulants"] is None
        # RTW-B and the hospital get nothing: their next message is about a new case / a pre-alert row.
        other = create(client)["id"]
        client.post(f"/api/cases/{other}/dispatch", json={"unit_id": "RTW-B"})
        assert amb_b.receive_json()["case_id"] == other
        client.post(f"/api/cases/{case_id}/prealert", json={"hospital_id": TC})
        assert hosp.receive_json()["type"] == "prealert.new"


# --------------------------------------------------------------------------- 3. prealert_hospital_id

def test_prealert_hospital_survives_redecide(client, fake_routing, hospital_keys):
    case_id = create(client)["id"]
    case = client.get(f"/api/cases/{case_id}").json()
    assert case["prealert_hospital_id"] is None and case["target_hospital_id"] == SU
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    client.post(f"/api/cases/{case_id}/prealert", json={})
    assert client.get(f"/api/cases/{case_id}").json()["prealert_hospital_id"] == TC

    # A later RACE / correction moves the recommendation but not the hospital that holds the pre-alert.
    case = client.post(f"/api/cases/{case_id}/race", json=RACE_2).json()
    assert case["target_hospital_id"] == SU and case["prealert_hospital_id"] == TC
    case = client.patch(f"/api/cases/{case_id}", json={"anticoagulants": True}).json()
    assert case["target_hospital_id"] == SU and case["prealert_hospital_id"] == TC

    # status.changed still reaches the pre-alerted hospital, not the new recommendation.
    with client.websocket_connect(f"/ws/hospital/{TC}") as h_tc, client.websocket_connect(f"/ws/hospital/{SU}") as h_su:
        h_tc.receive_json(), h_su.receive_json()
        client.post(f"/api/cases/{case_id}/status", json={"event": "transporting", "at": "2026-12-04T10:00:00Z"})
        assert h_tc.receive_json()["data"] == {"event": "transporting", "at": "2026-12-04T10:00:00Z"}
        client.post(f"/api/cases/{case_id}/prealert", json={"hospital_id": SU})        # explicit reroute
        assert h_su.receive_json()["type"] == "prealert.deleted"                       # never got the status
    assert client.get(f"/api/cases/{case_id}").json()["prealert_hospital_id"] == SU


def test_erasure_clears_prealert_hospital(client, fake_routing):
    case_id = prealerted(client)
    client.delete(f"/api/cases/{case_id}")
    assert client.get(f"/api/cases/{case_id}").status_code == 404
    resp = client.post(f"/api/prealerts/{case_id}/status", json={"hospital_id": TC, "event": "arrived"})
    assert resp.status_code == 404


# --------------------------------------------------------------------------- 4. POST /api/prealerts/{id}/status

def test_hospital_status_minimal_response_and_side_effects(client, fake_routing):
    case_id = prealerted(client)
    with client.websocket_connect("/ws/dispatch/main") as disp, \
            client.websocket_connect("/ws/ambulance/RTW-A") as amb, \
            client.websocket_connect(f"/ws/hospital/{TC}") as hosp:
        for ws in (disp, amb, hosp):
            ws.receive_json()
        resp = client.post(f"/api/prealerts/{case_id}/status",
                           json={"hospital_id": TC, "event": "arrived", "at": "2026-12-04T10:30:00+00:00"})
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert set(body) == {"case_id", "event", "at", "digest"}
        assert body["case_id"] == case_id and body["event"] == "arrived" and body["at"] == "2026-12-04T10:30:00Z"
        for secret in ("Musterweg", "3901", "52.85", "address", "callback", "race"):
            assert secret not in resp.text                                     # no case data to the hospital
        assert ledger.verify(case_id, "arrival", {"at": body["at"]}, body["digest"])
        assert client.get("/api/prealerts/ledger").json()[-1]["digest"] == body["digest"]

        msg = disp.receive_json()
        assert msg["type"] == "status.changed" and msg["data"]["event"] == "arrived"
        assert msg["data"]["case"]["status"] == "arrived"
        assert amb.receive_json()["data"]["event"] == "arrived"
        assert hosp.receive_json()["data"] == {"event": "arrived", "at": "2026-12-04T10:30:00Z"}

    body = client.post(f"/api/prealerts/{case_id}/status", json={"hospital_id": TC, "event": "groin"}).json()
    case = client.get(f"/api/cases/{case_id}").json()
    assert case["status"] == "treated" and case["timestamps"]["arrived"] == "2026-12-04T10:30:00Z"
    assert case["timestamps"]["groin"] == body["at"]
    events = [e["event"] for e in client.get("/api/prealerts/ledger").json()]
    assert events[-2:] == ["arrival", "groin"]


def test_hospital_status_forbidden_and_invalid(client, fake_routing):
    case_id = create(client)["id"]
    url = f"/api/prealerts/{case_id}/status"
    assert client.post(url, json={"hospital_id": TC, "event": "arrived"}).status_code == 403    # no pre-alert yet
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    client.post(f"/api/cases/{case_id}/prealert", json={})
    ledger_len = len(client.get("/api/prealerts/ledger").json())
    assert client.post(url, json={"hospital_id": OTHER, "event": "arrived"}).status_code == 403  # not the target
    assert client.post(url, json={"hospital_id": SU, "event": "needle"}).status_code == 403
    case = client.get(f"/api/cases/{case_id}").json()
    assert case["timestamps"]["arrived"] is None and case["status"] == "on_scene"                 # no side effects
    assert len(client.get("/api/prealerts/ledger").json()) == ledger_len
    for event in ("on_scene", "transporting", "closed"):                                          # crew-only events
        assert client.post(url, json={"hospital_id": TC, "event": event}).status_code == 422
    assert client.post(url, json={"event": "arrived"}).status_code == 422
    assert client.post(url, json={"hospital_id": TC, "event": "arrived", "at": "yesterday"}).status_code == 422
    assert client.post("/api/prealerts/TIB-ZZZZZZ/status", json={"hospital_id": TC, "event": "arrived"}).status_code == 404
    client.post(f"/api/cases/{case_id}/status", json={"event": "closed"})
    assert client.post(url, json={"hospital_id": TC, "event": "arrived"}).status_code == 409
    # The crew endpoint still returns the full Case.
    other = prealerted(client)
    full = client.post(f"/api/cases/{other}/status", json={"event": "arrived"}).json()
    assert full["address_text"] == CREATE_BODY["address_text"] and full["status"] == "arrived"


# --------------------------------------------------------------------------- 5. drive_minutes / ETA

def test_drive_minutes_uses_active_provider_and_speed_factor(monkeypatch):
    lat, lng = 52.85, 11.15
    provider = routing_service.get_provider(settings.routing_provider)
    expected = provider.durations_to_hospitals(lat, lng)["UKMD"] / 60.0
    factor = routing_service.load_time_constants()[0].ambulance_speed_factor
    assert routing_service.drive_minutes(lat, lng, "UKMD") == pytest.approx(expected * factor, abs=0.1)
    assert routing_service.drive_minutes(lat, lng, "NOPE") is None

    monkeypatch.setattr(routing_service, "load_time_constants",
                        lambda: (TimeConstants(ambulance_speed_factor=0.5), "test"))
    assert routing_service.drive_minutes(lat, lng, "UKMD") == pytest.approx(expected * 0.5, abs=0.1)


def test_eta_without_decision_uses_drive_minutes(client, hospital_keys, monkeypatch):
    def no_routing(req):
        raise NotImplementedError

    monkeypatch.setattr(routing_service, "decide", no_routing)
    monkeypatch.setattr(routing_service, "drive_minutes", lambda lat, lng, hid: 42.0)
    case_id = create(client)["id"]
    record = client.post(f"/api/cases/{case_id}/prealert", json={"hospital_id": TC}).json()
    payload = json.loads(open_sealed(record["ciphertext_b64"], hospital_keys[TC]))
    eta = (parse_iso(payload["eta_iso"]) - parse_iso(record["created_at"])).total_seconds() / 60
    assert payload["strategy"] == "unknown" and eta == pytest.approx(42)


def test_eta_failure_never_blocks_prealert(client, fake_routing, hospital_keys, monkeypatch):
    def broken(lat, lng, hid):
        raise RuntimeError("provider down")

    monkeypatch.setattr(routing_service, "drive_minutes", broken)
    case_id = create(client)["id"]
    record = client.post(f"/api/cases/{case_id}/prealert", json={"hospital_id": OTHER}).json()
    assert json.loads(open_sealed(record["ciphertext_b64"], hospital_keys[OTHER]))["eta_iso"] is None
    assert service.store.get(case_id).prealert_hospital_id == OTHER
