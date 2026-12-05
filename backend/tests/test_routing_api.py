"""HTTP tests for /api/hospitals, /api/routing and /api/region (no network: OSRM is stubbed)."""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routing import osrm_public


class _OfflineOsrm:
    def route_geometry(self, a, b):
        return None

    def route_steps(self, a, b, destination=None):
        return None


@pytest.fixture(autouse=True)
def offline_osrm(monkeypatch):
    """Geometry calls fall back to straight lines instead of hitting router.project-osrm.org."""
    monkeypatch.setattr(osrm_public, "_geometry_client", lambda: _OfflineOsrm())


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


SALZWEDEL = {"lat": 52.8712, "lng": 11.0874}       # handout SHOW-01 (farm road west of Salzwedel)
HANDOUT_IDS = {"UKH", "BGH", "MMH", "UKMD", "KMD", "BBG", "NMB", "WR", "WOB", "DE", "GA", "HDL", "HE", "SDL"}
HUBS = {"UKH", "BGH", "MMH", "UKMD", "KMD", "DE"}


def test_hospitals_list(client):
    r = client.get("/api/hospitals")
    assert r.status_code == 200
    hs = r.json()
    ids = {h["id"] for h in hs}
    assert ids == HANDOUT_IDS and len(ids) == len(hs)             # extension hospitals are off by default
    assert {h["id"] for h in hs if h["thrombectomy"]} == HUBS     # six hubs incl. Dessau; Bernburg is not one
    assert all(h["stroke_unit"] for h in hs)
    assert all(h["verified"] is True and h["source"] and h["extension"] is False for h in hs)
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
    body = {**SALZWEDEL, "race": 7, "lkw_minutes_ago": 69, "phase": "scene", "profile": "realistic"}
    r = client.post("/api/routing/decide", json={**body, "helicopter_available": True})
    assert r.status_code == 200
    d = r.json()
    assert d["nearest_stroke_unit_id"] == "GA" and d["baseline_hospital_id"] == "GA"
    assert d["recommended"] == "mothership" and d["recommended_hospital_id"] == "KMD" and d["lvo_suspected"] is True
    assert d["recommended_transport_mode"] == "air" and d["strategies"][1]["transport_mode"] == "air"
    assert d["minutes_saved_groin"] > 30 and d["p_lvo"] == pytest.approx(0.509, abs=0.001)
    assert d["time_profile"] == "realistic" and d["decision_mode"] == "rule" and d["constants_version"].startswith("realistic:")
    assert any("helicopter" in s.lower() for s in d["explanation"])
    # ground only: thrombolysis delay of going direct is above the 30 min rule limit -> stop at Gardelegen;
    # the expected-time mode (p_lvo 0.51) goes direct.
    ground = client.post("/api/routing/decide", json=body).json()
    assert ground["recommended"] == "drip_and_ship" and ground["recommended_hospital_id"] == "GA"
    assert all(s["transport_mode"] == "ground" for s in ground["strategies"])
    expected = client.post("/api/routing/decide", json={**body, "decision_mode": "expected"}).json()
    assert expected["recommended"] == "mothership" and expected["decision_mode"] == "expected"
    assert [s["key"] for s in d["strategies"]] == ["drip_and_ship", "mothership"]
    assert all(s["geometry"] is None for s in d["strategies"])
    assert 3 <= len(d["explanation"]) <= 6
    assert d["routing_provider"].startswith(("matrix", "haversine", "osrm_public"))
    assert d["constants_version"]


def test_decide_low_race_nearest_su(client):
    d = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 2}).json()
    assert d["recommended"] == "drip_and_ship" and d["recommended_hospital_id"] == "GA"
    assert d["minutes_saved_groin"] == 0


def test_decide_dispatch_phase_is_later(client):
    scene = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "phase": "scene"}).json()
    disp = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "phase": "dispatch"}).json()
    # realistic profile default: response 15 + on scene 20
    assert disp["strategies"][1]["groin_min"] == pytest.approx(scene["strategies"][1]["groin_min"] + 35, abs=0.15)
    own = client.post("/api/routing/decide", json={**SALZWEDEL, "race": 7, "phase": "dispatch", "response_min": 14}).json()
    assert own["strategies"][1]["groin_min"] == pytest.approx(scene["strategies"][1]["groin_min"] + 34, abs=0.15)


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
    assert [s["id"] for s in sc] == [f"SHOW-0{i}" for i in range(1, 9)]
    s1 = sc[0]
    assert s1["name"].startswith("SHOW-01") and "Salzwedel" in s1["description"] and s1["race"] == 7
    # scene decision point: LKW->call 35 + response 14 + on scene 20 (realistic)
    assert s1["lkw_minutes_ago"] == 69 and s1["response_min"] == 14 and s1["anticoagulants"] is None
    assert s1["helicopter_available"] is True and s1["daylight"] is True and s1["showcase"] is True
    assert s1["race_items"] == {"facial": 2, "arm": 2, "leg": 1, "gaze": 1, "aphasia": 1, "agnosia": 0}
    assert s1["weak_side"] == "right" and s1["call_time"] == "10:40" and s1["onset_known"] is True
    s6 = next(s for s in sc if s["id"] == "SHOW-06")
    assert s6["onset_known"] is False and s6["lkw_minutes_ago"] == 470 + 9 + 20
    assert client.get("/api/region/scenarios", params={"profile": "target"}).json()[0]["lkw_minutes_ago"] == 35 + 14 + 15
    for s in sc:
        body = {k: s[k] for k in ("lat", "lng", "race", "lkw_minutes_ago", "anticoagulants", "helicopter_available",
                                  "onset_known")}
        d = client.post("/api/routing/decide", json=body)
        assert d.status_code == 200
    d6 = client.post("/api/routing/decide", json={k: s6[k] for k in ("lat", "lng", "race", "lkw_minutes_ago",
                                                                     "onset_known")}).json()
    assert d6["recommended"] == "mothership" and d6["lysis_possible"] is False
    assert "late_window_requires_advanced_imaging" in d6["flags"]
    assert any("advanced imaging" in e for e in d6["explanation"])


def test_all_scenarios_no_ground_truth(client):
    every = client.get("/api/region/scenarios", params={"all": 1}).json()
    assert len(every) == 208 and every[0]["id"] == "SHOW-01" and every[8]["id"] == "SYN-001"
    assert client.get("/api/scenarios").json() == every
    assert len(client.get("/api/scenarios", params={"showcase": "false"}).json()) == 200
    forbidden = {"final_diagnosis", "lvo", "occlusion_site", "mimic_type", "thrombolysis_contraindicated",
                 "thrombectomy_candidate", "note"}
    assert not any(forbidden & set(s) for s in every)
    assert client.get("/api/scenarios/SHOW-02").json()["helicopter_available"] is False
    assert client.get("/api/scenarios/NOPE").status_code == 404
    d = client.get("/api/scenarios/SHOW-01/decision", params={"profile": "realistic", "mode": "rule"}).json()
    assert d["recommended"] == "mothership" and d["recommended_transport_mode"] == "air"
    d = client.get("/api/scenarios/SHOW-01/decision", params={"helicopter": "false"}).json()
    assert d["helicopter_available"] is False and d["recommended_transport_mode"] == "ground"


# -- turn-by-turn (steps=1) for the crew app's navigation view ---------------------------------------------------
_OSRM_STEPS = {
    "code": "Ok",
    "routes": [{
        "distance": 2150.0, "duration": 240.0,
        "geometry": {"type": "LineString", "coordinates": [[11.62, 52.12], [11.63, 52.125], [11.64, 52.13], [11.65, 52.13]]},
        "legs": [{"steps": [
            {"name": "Ernst-Reuter-Allee", "distance": 600.0, "duration": 70.0,
             "maneuver": {"type": "depart", "location": [11.62, 52.12], "bearing_after": 2}},
            {"name": "Breiter Weg", "distance": 900.0, "duration": 100.0,
             "maneuver": {"type": "turn", "modifier": "right", "location": [11.63, 52.125], "bearing_after": 91}},
            {"name": "Leipziger Straße", "distance": 650.0, "duration": 70.0,
             "maneuver": {"type": "roundabout", "modifier": "straight", "exit": 2, "location": [11.64, 52.13], "bearing_after": 180}},
            {"name": "", "distance": 0.0, "duration": 0.0,
             "maneuver": {"type": "arrive", "location": [11.65, 52.13], "bearing_after": 0}},
        ]}],
    }],
}


def test_geometry_steps_from_osrm(client, monkeypatch):
    provider = osrm_public.OsrmPublicProvider([], base_url="http://osrm.invalid")
    seen = {}

    def fake_get(path, params):
        seen.update(params)
        return _OSRM_STEPS

    monkeypatch.setattr(provider, "_get", fake_get)
    monkeypatch.setattr(osrm_public, "_geometry_client", lambda: provider)
    r = client.get("/api/routing/geometry", params={"from_lat": 52.12, "from_lng": 11.62, "to": "KMD", "steps": 1})
    assert r.status_code == 200
    assert seen == {"overview": "full", "geometries": "geojson", "steps": "true"}
    p = r.json()["properties"]
    assert p["source"] == "osrm" and p["steps_available"] is True and p["fallback_reason"] is None
    assert p["distance_m"] == 2150.0 and p["duration_s"] == 240.0 and p["distance_km"] == 2.1
    assert [s["instruction"] for s in p["steps"]] == [
        "Head north on Ernst-Reuter-Allee",
        "Turn right onto Breiter Weg",
        "At the roundabout, take the 2nd exit onto Leipziger Straße",
        "You have arrived at Klinikum Magdeburg",
    ]
    turn = p["steps"][1]
    assert turn["type"] == "turn" and turn["modifier"] == "right" and turn["location"] == [11.63, 52.125]
    assert turn["distance_m"] == 900.0 and turn["duration_s"] == 100.0 and turn["bearing_after"] == 91


def test_geometry_steps_offline_and_to_point(client):
    # the incident as target (to_lat/to_lng), OSRM down -> straight line, no steps, and it says so
    r = client.get("/api/routing/geometry",
                   params={"from_lat": 52.85, "from_lng": 11.15, "to_lat": 52.87, "to_lng": 11.09, "steps": "1"})
    assert r.status_code == 200
    p = r.json()["properties"]
    assert p["source"] == "straight" and p["steps_available"] is False and p["steps"] == []
    assert "OSRM" in p["fallback_reason"] and p["distance_m"] > 3000 and p["duration_s"] > 0
    # without steps the response is unchanged (backward compatible)
    r = client.get("/api/routing/geometry", params={"from_lat": 52.85, "from_lng": 11.15, "to": "UKMD"})
    assert set(r.json()["properties"]) == {"source", "duration_min", "distance_km"}
    assert client.get("/api/routing/geometry", params={"from_lat": 52.85, "from_lng": 11.15}).status_code == 422
