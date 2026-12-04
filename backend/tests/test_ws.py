"""WebSocket hub: privacy-aware fan-out, end to end through real sockets and as a pure policy."""
import json

import pytest
from starlette.websockets import WebSocketDisconnect

from app.cases.models import Case, CaseTimestamps, Location, RelayRecord
from app.privacy.seal import open_sealed
from app.realtime.hub import Broadcast, Hub, view_for
from test_cases_fakes import CREATE_BODY, RACE_7, OTHER, TC, client, fake_routing, hospital_keys  # noqa: F401

RELAY_FIELDS = set(RelayRecord.model_fields)


def no_plaintext(msg: dict) -> bool:
    text = json.dumps(msg)
    return not any(s in text for s in ("Musterweg", "3901", "52.85", "address_text", "race_score", "extraction"))


def test_hello_and_unknown_role(client):
    with client.websocket_connect("/ws/dispatch/main") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello" and hello["data"] == {"role": "dispatch", "id": "main"}
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/admin/x") as ws:
            ws.receive_json()


def test_fanout_end_to_end(client, fake_routing, hospital_keys):
    from app.realtime.hub import hub

    with client.websocket_connect("/ws/dispatch/main") as disp, \
            client.websocket_connect(f"/ws/hospital/{TC}") as h_tc, \
            client.websocket_connect(f"/ws/hospital/{OTHER}") as h_other, \
            client.websocket_connect("/ws/ambulance/RTW-A") as amb_a, \
            client.websocket_connect("/ws/ambulance/RTW-B") as amb_b:
        for ws in (disp, h_tc, h_other, amb_a, amb_b):
            assert ws.receive_json()["type"] == "hello"
        assert hub.connection_count() == 5

        c1 = client.post("/api/cases", json=CREATE_BODY).json()["id"]
        msg = disp.receive_json()
        assert msg["type"] == "case.created" and msg["data"]["case"]["address_text"] == CREATE_BODY["address_text"]

        client.post(f"/api/cases/{c1}/dispatch", json={"unit_id": "RTW-A"})
        assert disp.receive_json()["type"] == "case.dispatched"
        msg = amb_a.receive_json()
        assert msg["type"] == "case.dispatched" and msg["case_id"] == c1
        assert msg["data"]["case"]["callback_number"] == CREATE_BODY["callback_number"]   # crew needs it

        client.post(f"/api/cases/{c1}/race", json=RACE_7)
        assert disp.receive_json()["type"] == "case.updated"
        assert amb_a.receive_json()["data"]["case"]["race_score"] == 7

        client.post(f"/api/cases/{c1}/prealert", json={})
        msg = disp.receive_json()
        assert msg["type"] == "prealert.new" and set(msg["data"]) == {"case", "record"}
        for hospital_ws in (h_tc, h_other):     # every hospital gets the ciphertext row, nothing else
            msg = hospital_ws.receive_json()
            assert msg["type"] == "prealert.new" and set(msg["data"]) == {"record"}
            assert set(msg["data"]["record"]) == RELAY_FIELDS and no_plaintext(msg)
        record = msg["data"]["record"]
        assert record["target_hospital_id"] == TC
        assert json.loads(open_sealed(record["ciphertext_b64"], hospital_keys[TC]))["race"] == 7
        with pytest.raises(Exception):
            open_sealed(record["ciphertext_b64"], hospital_keys[OTHER])

        client.post(f"/api/cases/{c1}/status", json={"event": "arrived", "at": "2026-12-04T10:30:00Z"})
        assert disp.receive_json()["type"] == "status.changed"
        assert amb_a.receive_json()["data"]["event"] == "arrived"
        msg = h_tc.receive_json()
        assert msg["type"] == "status.changed" and msg["data"] == {"event": "arrived", "at": "2026-12-04T10:30:00Z"}

        # A second case for RTW-B: B's first event is about c2 -> B never saw any of c1's events.
        c2 = client.post("/api/cases", json=CREATE_BODY).json()["id"]
        client.post(f"/api/cases/{c2}/dispatch", json={"unit_id": "RTW-B"})
        assert [disp.receive_json()["type"] for _ in range(2)] == ["case.created", "case.dispatched"]
        msg = amb_b.receive_json()
        assert msg["type"] == "case.dispatched" and msg["case_id"] == c2

        client.delete(f"/api/cases/{c1}")
        assert [disp.receive_json()["type"] for _ in range(2)] == ["prealert.deleted", "case.deleted"]
        msg = amb_a.receive_json()       # status.changed -> (nothing of c2) -> case.deleted
        assert msg["type"] == "case.deleted" and msg["case_id"] == c1 and "case" not in msg["data"]
        for hospital_ws in (h_tc, h_other):
            # h_other's next message after prealert.new is the deletion: it never got status.changed.
            msg = hospital_ws.receive_json()
            assert msg["type"] == "prealert.deleted" and msg["data"]["record"]["case_id"] == c1
            msg = hospital_ws.receive_json()
            assert msg == {"type": "case.deleted", "case_id": c1, "data": {}, "ts": msg["ts"]}
    assert hub.connection_count() == 0                    # rooms cleaned up on disconnect


def test_reroute_emits_prealert_deleted_for_old_row(client, fake_routing, hospital_keys):
    c1 = client.post("/api/cases", json=CREATE_BODY).json()["id"]
    client.post(f"/api/cases/{c1}/race", json=RACE_7)
    client.post(f"/api/cases/{c1}/prealert", json={})
    with client.websocket_connect(f"/ws/hospital/{TC}") as h_tc:
        h_tc.receive_json()
        client.post(f"/api/cases/{c1}/prealert", json={"hospital_id": OTHER})
        old = h_tc.receive_json()
        new = h_tc.receive_json()
    assert old["type"] == "prealert.deleted" and old["data"]["record"]["target_hospital_id"] == TC
    assert new["type"] == "prealert.new" and new["data"]["record"]["target_hospital_id"] == OTHER


# --------------------------------------------------------------------------- pure policy + hub mechanics

def sample_case(unit_id: str | None = "RTW-A") -> Case:
    return Case(id="TIB-ABC234", location=Location(lat=52.1, lng=11.6), address_text="Secret street 1",
                callback_number="0391", unit_id=unit_id, timestamps=CaseTimestamps(call="2026-12-04T09:00:00Z"))


def test_view_for_policy_matrix():
    case = sample_case()
    record = RelayRecord(case_id=case.id, target_hospital_id="UKMD", ciphertext_b64="Y3Q=",
                         created_at="x", expires_at="y")
    created = Broadcast.for_case("case.created", case)
    alert = Broadcast.for_case("prealert.new", case, record=record)
    status = Broadcast.for_case("status.changed", case, status={"event": "arrived", "at": "t"},
                                status_hospital_ids=frozenset({"UKMD"}))

    assert view_for("dispatch", "main", created)["data"]["case"]["address_text"] == "Secret street 1"
    assert view_for("region", "x", alert)["data"]["record"]["ciphertext_b64"] == "Y3Q="
    assert view_for("ambulance", "RTW-A", created)["data"]["case"]["callback_number"] == "0391"
    assert view_for("ambulance", "RTW-B", created) is None
    assert view_for("ambulance", "RTW-A", alert) is None                 # pre-alerts are hospital business
    assert view_for("hospital", "UKMD", created) is None                 # never plaintext case data
    assert view_for("hospital", "KMD", alert)["data"] == {"record": record.model_dump(mode="json")}
    assert view_for("hospital", "UKMD", status)["data"] == {"event": "arrived", "at": "t"}
    assert view_for("hospital", "KMD", status) is None
    assert view_for("nobody", "x", created) is None


class FakeSocket:
    def __init__(self, fail: bool = False) -> None:
        self.sent: list[dict] = []
        self.fail = fail

    async def accept(self) -> None:
        pass

    async def send_json(self, msg: dict) -> None:
        if self.fail:
            raise RuntimeError("connection closed")
        self.sent.append(msg)


async def test_hub_publish_drops_dead_sockets():
    hub = Hub()
    alive, dead, other_unit = FakeSocket(), FakeSocket(), FakeSocket()
    await hub.connect(alive, "ambulance", "RTW-A")
    await hub.connect(dead, "ambulance", "RTW-A")
    await hub.connect(other_unit, "ambulance", "RTW-B")
    dead.fail = True
    delivered = await hub.publish(Broadcast.for_case("case.updated", sample_case()))
    assert delivered == 1
    assert [m["type"] for m in alive.sent] == ["hello", "case.updated"]
    assert [m["type"] for m in other_unit.sent] == ["hello"]
    assert hub.connection_count() == 2
    hub.disconnect(alive, "ambulance", "RTW-A")
    hub.disconnect(other_unit, "ambulance", "RTW-B")
    assert hub.rooms == {}


async def test_redispatch_notifies_previous_unit():
    hub = Hub()
    old_unit = FakeSocket()
    await hub.connect(old_unit, "ambulance", "RTW-OLD")
    await hub.publish(Broadcast.for_case("case.dispatched", sample_case("RTW-NEW"), unit_ids={"RTW-OLD"}))
    assert old_unit.sent[-1]["data"]["case"]["unit_id"] == "RTW-NEW"
