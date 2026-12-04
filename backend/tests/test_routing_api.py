"""HTTP tests for /api/hospitals, /api/routing and /api/region (no network: OSRM is stubbed)."""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routing import osrm_public


class _OfflineOsrm:
    def route_geometry(self, a, b):
        return None


@pytest.fixture(autouse=True)
def offline_osrm(monkeypatch):
    """Geometry calls fall back to straight lines instead of hitting router.project-osrm.org."""
    monkeypatch.setattr(osrm_public, "_geometry_client", lambda: _OfflineOsrm())


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


SALZWEDEL = {"lat": 52.85, "lng": 11.15}


def test_hospitals_list(client):
    r = client.get("/api/hospitals")
    assert r.status_code == 200
    hs = r.json()
    ids = {h["id"] for h in hs}
    assert {"UKMD", "KMD", "BGH", "MMH", "UKH", "UEL", "UKL"} <= ids
    assert len(ids) == len(hs)
    assert all(h["verified"] is False and h["source"] for h in hs)
    assert all(50.5 < h["lat"] < 53.5 and 10.0 < h["lng"] < 13.5 for h in hs)
    assert any(h["thrombectomy"] for h in hs) and any(h["stroke_unit"] and not h["thrombectomy"] for h in hs)
    assert not any("key" in k for h in hs for k in h)


def test_units_route_before_hospital_id(client):
    r = client.get("/api/hospitals/units")
    assert r.status_code == 200
    assert [u["id"] for u in r.json()] == ["RTW-MD-1", "RTW-SAW-1", "RTW-HAL-1", "RTW-WR-1"]
    assert set(r.json()[0]) == {"id", "name", "base_lat", "base_lng"}


def test_hospital_by_id_and_404(client):
    assert client.get("/api/hospitals/UKMD").json()["city"] == "Magdeburg"
    assert client.get("/api/hospitals/NOPE").status_code == 404


def test_decide_salzwedel_pitch_scenario(client):
    r = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "lkw_minutes_ago": 60, "phase": "scene"})
    assert r.status_code == 200
    d = r.json()
    assert d["nearest_stroke_unit_id"] == "UEL" and d["baseline_hospital_id"] == "UEL"
    assert d["recommended"] == "mothership" and d["lvo_suspected"] is True
    assert d["minutes_saved_groin"] > 30
    assert [s["key"] for s in d["strategies"]] == ["drip_and_ship", "mothership"]
    assert all(s["geometry"] is None for s in d["strategies"])
    assert 3 <= len(d["explanation"]) <= 6
    assert d["routing_provider"].startswith(("matrix", "haversine", "osrm_public"))
    assert d["constants_version"]


def test_decide_low_race_nearest_su(client):
    d = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 2}).json()
    assert d["recommended"] == "drip_and_ship" and d["recommended_hospital_id"] == "UEL"
    assert d["minutes_saved_groin"] == 0


def test_decide_dispatch_phase_is_later(client):
    scene = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "phase": "scene"}).json()
    disp = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "phase": "dispatch"}).json()
    assert disp["strategies"][1]["groin_min"] == pytest.approx(scene["strategies"][1]["groin_min"] + 32, abs=0.15)


def test_decide_with_geometry_straight_fallback(client):
    d = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "include_geometry": True}).json()
    a, b = d["strategies"]
    legs_a = a["geometry"]["features"]
    assert [f["properties"]["leg"] for f in legs_a] == ["to_first", "transfer"]
    assert legs_a[0]["properties"]["source"] == "straight"
    assert legs_a[0]["geometry"]["coordinates"][0] == [SALZWEDEL["lng"], SALZWEDEL["lat"]]
    assert [f["properties"]["leg"] for f in b["geometry"]["features"]] == ["to_first"]


def test_decide_validation(client):
    assert client.post("/api/routing/decide", json={"lat": 52.0}).status_code == 422
    assert client.post("/api/routing/decide", json={**SALZWEDEL, "race": 12}).status_code == 422


def test_geometry_endpoint(client):
    r = client.get("/api/routing/geometry", params={"from_lat": 52.85, "from_lng": 11.15, "to": "UKMD"})
    assert r.status_code == 200
    f = r.json()
    assert f["type"] == "Feature" and f["geometry"]["type"] == "LineString"
    assert f["properties"]["source"] == "straight"
    assert 60 < f["properties"]["duration_min"] < 140 and f["properties"]["distance_km"] > 50
    r = client.get("/api/routing/geometry", params={"from_hospital": "UKMD", "to": "UKH"})
    assert r.status_code == 200 and 50 < r.json()["properties"]["duration_min"] < 70
    assert client.get("/api/routing/geometry", params={"to": "UKMD"}).status_code == 422
    assert client.get("/api/routing/geometry", params={"from_hospital": "UKMD", "to": "XX"}).status_code == 404


def test_region_grid(client):
    r = client.get("/api/region/grid", params={"race": 7, "lkw_minutes_ago": 60, "anticoagulants": "false"})
    assert r.status_code == 200
    g = r.json()
    assert g["type"] == "FeatureCollection" and g["cell_size_deg"] > 0
    assert g["cell_size_lng_deg"] > 0 and g["routing_provider"] in ("matrix", "haversine") and g["constants_version"]
    assert g["params"] == {"race": 7, "lkw_minutes_ago": 60, "anticoagulants": False}   # RegionGrid in types.ts
    assert len(g["features"]) > 500
    props = g["features"][0]["properties"]
    assert set(props) == {"best", "minutes_saved_groin", "needle_delay_min", "nearest_su_id", "nearest_tc_id"}
    bests = {f["properties"]["best"] for f in g["features"]}
    assert bests == {"drip_and_ship", "mothership"}
    low = client.get("/api/region/grid", params={"race": 2}).json()
    assert {f["properties"]["best"] for f in low["features"]} == {"drip_and_ship"}


def test_region_scenarios(client):
    r = client.get("/api/region/scenarios")
    assert r.status_code == 200
    sc = r.json()
    assert sc[0]["id"] == "salzwedel" and sc[0]["race"] == 7
    assert any(s["id"] == "harz" for s in sc)
    assert any(s["race"] < 5 for s in sc)
    for s in sc:
        d = client.post("/api/routing/decide", json={k: s[k] for k in ("lat", "lng", "race", "lkw_minutes_ago",
                                                                       "anticoagulants")})
        assert d.status_code == 200
