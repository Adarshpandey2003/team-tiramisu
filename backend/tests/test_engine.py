"""Decision engine, config and routing providers.

Engine cases use a tiny synthetic network with hand-computed numbers and a fixed LEGACY set of time
constants, independent of data/time_profiles.yaml (DTN 30, DTG direct 60, DTG transfer 45, DIDO 90,
transfer overhead 15, speed factor 1.0, response 12, on scene 20, max needle delay 30, lysis window 270,
EVT window 1440, RACE threshold 5). Profile, helicopter, p_lvo and wake-up tests are in test_engine_handout.py.

    SU   stroke unit only        drive 20 min
    TC1  thrombectomy center     drive 50 min     transfer SU->TC1 40 min
    TC2  thrombectomy center     drive 80 min     transfer SU->TC2 25 min  (nearest TC *from the SU*)

    A (drip-and-ship): needle = 20 + 30 = 50
                       groin  = 20 + 90 + 15 + 25 + 45 = 195   (transfer to TC2)
    B (mothership):    needle = 50 + 30 = 80
                       groin  = 50 + 60 = 110
    -> B saves 85 min to groin and delays the needle by exactly 30 min (= limit).
"""
import json

import pytest

from app.routing import engine
from app.routing.config import TimeConstants, load_time_constants
from app.routing.grid import generate_grid, load_boundary, point_in_polygons, steps_deg
from app.routing.haversine import HaversineProvider, haversine_km
from app.routing.matrix import MatrixProvider
from app.routing.models import Hospital
from app.routing.provider import cached_hospitals, effective_provider_name, get_provider

C = TimeConstants(profile="legacy", response_to_scene_min=12, on_scene_min=20, door_to_groin_direct_min=60,
                  door_to_groin_transfer_min=45, door_in_door_out_min=90, transfer_overhead_min=15,
                  ambulance_speed_factor=1.0)


def H(hid: str, su: bool, tc: bool, lat: float = 52.0, lng: float = 11.0) -> Hospital:
    return Hospital(id=hid, name=f"Hospital {hid}", city=f"City{hid}", state="ST", lat=lat, lng=lng,
                    stroke_unit=su, thrombectomy=tc, level="comprehensive" if tc else "regional")


HOSPITALS = [H("SU", True, False), H("TC1", True, True), H("TC2", True, True)]
TRANSFER_MIN = {("SU", "TC1"): 40, ("SU", "TC2"): 25, ("TC1", "TC2"): 30}


def transfer(a: str, b: str) -> float:
    if a == b:
        return 0.0
    return TRANSFER_MIN.get((a, b), TRANSFER_MIN.get((b, a))) * 60.0


def secs(**minutes: float) -> dict[str, float]:
    return {k: v * 60.0 for k, v in minutes.items()}


BASE = secs(SU=20, TC1=50, TC2=80)


def decide(durations=None, c: TimeConstants = C, hospitals=HOSPITALS, **kw):
    return engine.decide(durations or BASE, transfer, hospitals, c, constants_version="t", routing_provider="test", **kw)


def strat(d, key):
    return next(s for s in d.strategies if s.key == key)


# --------------------------------------------------------------------------------------- engine
def test_strategy_times_hand_computed():
    d = decide(race=7)
    a, b = strat(d, "drip_and_ship"), strat(d, "mothership")
    assert (a.first_hospital_id, a.thrombectomy_hospital_id) == ("SU", "TC2")   # nearest TC from the SU
    assert (a.drive_to_first_min, a.transfer_drive_min, a.needle_min, a.groin_min) == (20, 25, 50, 195)
    assert (b.first_hospital_id, b.thrombectomy_hospital_id) == ("TC1", "TC1")
    assert (b.drive_to_first_min, b.transfer_drive_min, b.needle_min, b.groin_min) == (50, None, 80, 110)
    assert [s.key for s in d.strategies] == ["drip_and_ship", "mothership"]
    assert d.nearest_stroke_unit_id == "SU" and d.nearest_thrombectomy_id == "TC1"
    assert d.baseline_hospital_id == "SU"
    assert d.constants_version == "t" and d.routing_provider == "test"


def test_race_below_threshold_goes_to_nearest_su():
    d = decide(race=4)
    assert d.recommended == "drip_and_ship" and d.recommended_hospital_id == "SU"
    assert d.lvo_suspected is False
    assert d.minutes_saved_groin == 0 and d.minutes_saved_needle == 0
    assert any("below 5" in s for s in d.explanation)


def test_race_unknown_goes_to_su_and_says_reevaluate():
    d = decide(race=None)
    assert d.recommended == "drip_and_ship" and d.lvo_suspected is False
    assert any("RACE pending" in s and "re-evaluate on scene" in s for s in d.explanation)


def test_race_high_mothership_when_delay_within_limit():
    d = decide(race=7)              # delay exactly 30 = limit (inclusive)
    assert d.recommended == "mothership" and d.recommended_hospital_id == "TC1"
    assert d.lvo_suspected is True and d.lysis_possible is True
    assert d.minutes_saved_groin == 85
    assert d.minutes_saved_needle == -30
    assert any("saves 85 min" in s for s in d.explanation)


def test_race_high_drip_and_ship_when_needle_delay_too_long():
    d = decide(secs(SU=20, TC1=55, TC2=80), race=7)     # B: needle 85 (+35), groin 115
    assert strat(d, "mothership").groin_min == 115
    assert d.recommended == "drip_and_ship" and d.recommended_hospital_id == "SU"
    assert d.minutes_saved_groin == 0
    assert any("delay thrombolysis by 35 min" in s for s in d.explanation)


def test_race_high_drip_and_ship_when_direct_is_not_faster_to_groin():
    # transfer SU->TC1 only 10 min: A groin = 20+90+15+10+45 = 180; B groin = 150+60 = 210
    d = engine.decide(secs(SU=20, TC1=150), lambda a, b: 0.0 if a == b else 600.0,
                      [H("SU", True, False), H("TC1", True, True)], C, race=8)
    assert strat(d, "drip_and_ship").groin_min == 180 and strat(d, "mothership").groin_min == 210
    assert d.recommended == "drip_and_ship"
    assert d.minutes_saved_groin == 0


def test_outside_lysis_window_goes_direct_even_with_long_delay():
    # LKW 240 min: needle at SU would be 290 > 270 -> no lysis anywhere; B's delay (35) is irrelevant
    d = decide(secs(SU=20, TC1=55, TC2=80), race=7, lkw_minutes_ago=240)
    assert d.lysis_possible is False
    assert d.recommended == "mothership"
    assert all(s.needle_min is None and s.onset_to_needle_min is None for s in d.strategies)
    assert d.minutes_saved_needle == 0
    assert d.minutes_saved_groin == 195 - 115
    assert any("4.5 h lysis window" in s for s in d.explanation)


def test_anticoagulated_goes_direct_and_no_lysis():
    d = decide(secs(SU=20, TC1=55, TC2=80), race=6, anticoagulants=True)
    assert d.lysis_possible is False and d.recommended == "mothership"
    assert all(s.needle_min is None for s in d.strategies)
    assert any("anticoagulated" in s for s in d.explanation)


def test_anticoagulated_low_race_still_nearest_su():
    d = decide(race=2, anticoagulants=True)
    assert d.lysis_possible is False and d.recommended == "drip_and_ship"


def test_direct_would_close_open_lysis_window_keeps_drip_and_ship():
    # LKW 200: needle at SU 250 (<= 270, lysis ok), direct needle 280 (> 270): don't throw lysis away
    d = decide(race=7, lkw_minutes_ago=200)
    assert d.lysis_possible is True
    assert strat(d, "drip_and_ship").needle_min == 50 and strat(d, "mothership").needle_min is None
    assert d.recommended == "drip_and_ship"


def test_beyond_evt_window_no_benefit_goes_to_su():
    d = decide(race=8, lkw_minutes_ago=1400)       # direct groin at 1510 > 1440
    assert d.recommended == "drip_and_ship"
    assert any("24 h" in s for s in d.explanation)


def test_onset_fields_add_lkw():
    d = decide(race=7, lkw_minutes_ago=60)
    a, b = strat(d, "drip_and_ship"), strat(d, "mothership")
    assert (a.onset_to_needle_min, a.onset_to_groin_min) == (110, 255)
    assert (b.onset_to_needle_min, b.onset_to_groin_min) == (140, 170)
    assert d.recommended == "mothership"


def test_nearest_su_is_thrombectomy_center_same_hospital():
    d = decide(secs(SU=30, TC1=10, TC2=80), race=7)
    a, b = strat(d, "drip_and_ship"), strat(d, "mothership")
    assert a.first_hospital_id == b.first_hospital_id == "TC1"
    assert a.thrombectomy_hospital_id == "TC1" and a.transfer_drive_min is None
    assert (a.needle_min, a.groin_min) == (40, 70) == (b.needle_min, b.groin_min)
    assert d.recommended_hospital_id == "TC1" and d.baseline_hospital_id == "TC1"
    assert d.minutes_saved_groin == 0 and d.minutes_saved_needle == 0
    assert any("also performs thrombectomy" in s for s in d.explanation)


def test_dispatch_phase_adds_response_and_on_scene():
    scene = decide(race=7, phase="scene")
    disp = decide(race=7, phase="dispatch")
    off = C.response_to_scene_min + C.on_scene_min      # 32
    for s0, s1 in zip(scene.strategies, disp.strategies):
        assert s1.needle_min == s0.needle_min + off
        assert s1.groin_min == s0.groin_min + off
        assert s1.drive_to_first_min == s0.drive_to_first_min
    assert disp.recommended == scene.recommended
    assert disp.minutes_saved_groin == scene.minutes_saved_groin
    assert any("dispatch phase" in s for s in disp.explanation)


def test_dispatch_phase_offset_counts_against_lysis_window():
    # LKW 200, dispatch: needle at SU = 32 + 50 = 82 -> 282 > 270: lysis impossible
    assert decide(race=7, lkw_minutes_ago=200, phase="scene").lysis_possible is True
    assert decide(race=7, lkw_minutes_ago=200, phase="dispatch").lysis_possible is False


def test_speed_factor_scales_drives_only():
    c = C.model_copy(update={"ambulance_speed_factor": 0.5})
    d = decide(race=7, c=c)
    a, b = strat(d, "drip_and_ship"), strat(d, "mothership")
    assert (a.drive_to_first_min, a.transfer_drive_min, a.groin_min) == (10, 12.5, 10 + 90 + 15 + 12.5 + 45)
    assert (b.drive_to_first_min, b.needle_min) == (25, 55)


def test_explanation_length_always_3_to_6():
    cases = [dict(race=None), dict(race=3), dict(race=7), dict(race=7, lkw_minutes_ago=240),
             dict(race=7, anticoagulants=True, phase="dispatch"), dict(race=9, lkw_minutes_ago=1400),
             dict(race=7, lkw_minutes_ago=300, phase="dispatch")]
    for kw in cases:
        d = decide(**kw)
        assert 3 <= len(d.explanation) <= 6, (kw, d.explanation)
        assert all(isinstance(s, str) and s for s in d.explanation)


def test_unreachable_raises():
    with pytest.raises(engine.NoHospitalReachable):
        decide(secs(SU=20), race=7)


def test_region_cell():
    d = decide(race=7)
    cell = engine.region_cell(52.0, 11.0, d)
    assert cell.best == "mothership" and cell.minutes_saved_groin == 85
    assert cell.needle_delay_min == 30 and cell.nearest_su_id == "SU" and cell.nearest_tc_id == "TC1"


# --------------------------------------------------------------------------------------- config
def test_time_constants_loaded_with_version():
    c, version = load_time_constants(profile="realistic")
    assert c.door_to_needle_min == 30 and c.race_lvo_threshold == 5 and c.profile == "realistic"
    prof, digest = version.split(":")
    assert prof == "realistic" and len(digest) == 12 and all(ch in "0123456789abcdef" for ch in digest)


def test_missing_constants_file_uses_defaults(tmp_path):
    c, version = load_time_constants(tmp_path / "nope.yaml", profile="realistic")
    assert version == "defaults" and c == TimeConstants()
    t, _ = load_time_constants(tmp_path / "nope.yaml", profile="target")
    assert (t.door_in_door_out_min, t.door_to_groin_direct_min, t.on_scene_min) == (60, 60, 15)


# ------------------------------------------------------------------------------------ providers
MD = (52.1307, 11.6271)       # Magdeburg centre
HAL = (51.4825, 11.9697)      # Halle centre


def test_haversine_distance_and_speed():
    km = haversine_km(*MD, *HAL)
    assert 75 < km < 80
    p = HaversineProvider([])
    assert p.duration_between(MD, HAL) == pytest.approx(km * 1.3 / 70 * 3600)


def _tiny_matrix(tmp_path, durations=None):
    """2x2 lattice at 52.0/11.0 with 0.02 deg steps, one hospital 'TC1'."""
    data = {
        "origin": [52.0, 11.0], "lat_step": 0.02, "lng_step": 0.02, "grid_step_km": 2.0,
        "hospital_ids": ["TC1"],
        "grid_points": [[52.0, 11.0], [52.0, 11.02], [52.02, 11.0], [52.02, 11.02]],
        "durations_s": durations or [[600], [600], [600], [600]],
        "transfer_s": [[0]],
    }
    p = tmp_path / "m.json"
    p.write_text(json.dumps(data), encoding="utf-8")
    return p


def test_matrix_on_grid_point_and_access_leg(tmp_path):
    hs = [H("TC1", True, True, 52.3, 11.3)]
    mp = MatrixProvider(hs, path=_tiny_matrix(tmp_path))
    assert mp.available and effective_provider_name(mp) == "matrix"
    assert mp.durations_to_hospitals(52.0, 11.0)["TC1"] == pytest.approx(600, abs=20)   # neighbours add a little
    # between grid points: value + access leg at 40 km/h (~1 km -> ~90 s)
    v = mp.durations_to_hospitals(52.01, 11.01)["TC1"]
    assert 600 < v < 600 + 1.5 / 40 * 3600


def test_matrix_drops_snapped_outliers(tmp_path):
    hs = [H("TC1", True, True, 52.3, 11.3)]
    mp = MatrixProvider(hs, path=_tiny_matrix(tmp_path, [[600], [600], [600], [3600]]))
    v = mp.durations_to_hospitals(52.012, 11.012)["TC1"]    # nearest point is the 3600 s outlier
    assert v < 800


def test_matrix_outside_grid_and_missing_file_fall_back_to_haversine(tmp_path):
    hs = [H("TC1", True, True, 52.3, 11.3)]
    hav = HaversineProvider(hs)
    mp = MatrixProvider(hs, path=_tiny_matrix(tmp_path))
    assert mp.durations_to_hospitals(53.0, 12.0) == hav.durations_to_hospitals(53.0, 12.0)
    missing = MatrixProvider(hs, path=tmp_path / "absent.json")
    assert not missing.available and effective_provider_name(missing) == "matrix(haversine-fallback)"
    assert missing.durations_to_hospitals(52.0, 11.0) == hav.durations_to_hospitals(52.0, 11.0)


def test_real_matrix_sanity_vs_haversine():
    """Precomputed OSRM matrix: Magdeburg -> Halle about 1 h; same ballpark as haversine."""
    mp, hav = get_provider("matrix"), get_provider("haversine")
    assert mp.available, "backend/data/travel_matrix.json should be present"
    m = mp.durations_to_hospitals(*MD)
    h = hav.durations_to_hospitals(*MD)
    assert set(m) == {x.id for x in cached_hospitals()}
    assert 55 * 60 < m["UKH"] < 75 * 60
    for hid in ("UKH", "BBG", "WR", "GA", "DE"):
        assert 0.6 < m[hid] / h[hid] < 1.4, hid
    assert 50 * 60 < mp.transfer("UKMD", "UKH") < 70 * 60
    assert mp.transfer("UKMD", "UKMD") == 0


# ------------------------------------------------------------------------------------- boundary
def test_point_in_state_boundary():
    polys = load_boundary()
    assert point_in_polygons(*MD, polys)
    assert point_in_polygons(*HAL, polys)
    assert point_in_polygons(52.85, 11.15, polys)          # Salzwedel
    assert not point_in_polygons(52.52, 13.40, polys)      # Berlin
    assert not point_in_polygons(51.34, 12.37, polys)      # Leipzig
    assert not point_in_polygons(52.97, 10.56, polys)      # Uelzen


def test_generated_grid_matches_matrix_lattice():
    g = generate_grid()
    assert (g["lat_step"], g["lng_step"]) == steps_deg(3.0)
    assert 2000 < len(g["points"]) < 2700
