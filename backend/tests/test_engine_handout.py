"""Handout alignment: time profiles, helicopter legs, p_lvo, expected-time mode, wake-up windows,
extension-hospital flag and the handout scenario loader."""
import json

import pytest

from app.routing import engine, service
from app.routing.config import TimeConstants, load_time_constants
from app.routing.haversine import haversine_km
from app.routing.lvo import group_probabilities, p_lvo, p_lvo_table
from app.routing.models import DecideRequest, Hospital
from app.routing.provider import cached_hospitals, get_provider
from app.routing.scenarios import (HANDOUT_DIR, _load, decide_for_scenario, decide_request_for_scenario,
                                   load_handout_scenarios, scene_lkw_minutes)
from app.settings import settings

HANDOUT_TARGETS = json.loads((HANDOUT_DIR / "time-targets.json").read_text(encoding="utf-8"))

# Same synthetic network as test_engine.py, now with legacy constants but zero overhead and speed 1.0.
C = TimeConstants(profile="test", response_to_scene_min=12, on_scene_min=20, door_to_groin_direct_min=60,
                  door_to_groin_transfer_min=45, door_in_door_out_min=90, transfer_overhead_min=0,
                  ambulance_speed_factor=1.0)


def H(hid, su, tc, lat=52.0, lng=11.0):
    return Hospital(id=hid, name=f"Hospital {hid}", city=f"City{hid}", state="ST", lat=lat, lng=lng,
                    stroke_unit=su, thrombectomy=tc, level="regional")


def secs(**minutes):
    return {k: v * 60.0 for k, v in minutes.items()}


def strat(d, key):
    return next(s for s in d.strategies if s.key == key)


# ------------------------------------------------------------------------------------------- profiles
def test_profiles_match_handout_time_targets():
    t, vt = load_time_constants(profile="target")
    r, vr = load_time_constants(profile="realistic")
    h = HANDOUT_TARGETS
    assert vt.startswith("target:") and vr.startswith("realistic:") and vt.split(":")[1] == vr.split(":")[1]
    assert (t.on_scene_min, r.on_scene_min) == (h["on_scene_min"]["low"], h["on_scene_min"]["high"])
    assert t.door_to_needle_min == r.door_to_needle_min == h["door_to_needle_min"]["target"]
    assert (t.door_to_groin_direct_min, r.door_to_groin_direct_min) == tuple(h["door_to_groin_min"]["direct_arrival"].values())
    assert (t.door_to_groin_transfer_min, r.door_to_groin_transfer_min) == (30, 45)
    assert (t.door_in_door_out_min, r.door_in_door_out_min) == (h["door_in_door_out_min"]["target"],
                                                               h["door_in_door_out_min"]["realistic_median"])
    for c in (t, r):
        assert c.lysis_window_min == h["thrombolysis_window_h"] * 60
        assert c.thrombectomy_simple_window_min == h["thrombectomy_window_h"]["standard"] * 60
        assert c.thrombectomy_window_min == h["thrombectomy_window_h"]["extended_selected"] * 60
        assert c.ambulance_speed_factor == 0.85 and c.transfer_overhead_min == 0      # DIDO includes the overhead
        assert c.helicopter_cruise_kmh == h["helicopter_assumption"]["cruise_kmh"]
        assert c.helicopter_dispatch_and_liftoff_min == h["helicopter_assumption"]["dispatch_and_liftoff_min"]
        assert c.helicopter_landing_to_door_min == h["helicopter_assumption"]["landing_to_door_min"]
        assert c.race_lvo_threshold == h["race_lvo_threshold"]


def test_default_profile_is_realistic_and_request_can_override():
    assert settings.time_profile == "realistic"
    base = dict(lat=52.8712, lng=11.0874, race=7, lkw_minutes_ago=69)
    real = service.decide(DecideRequest(**base))
    targ = service.decide(DecideRequest(**base, profile="target"))
    assert real.time_profile == "realistic" and targ.time_profile == "target"
    # same drives, faster in-hospital processes in the target profile
    assert strat(targ, "mothership").groin_min == pytest.approx(strat(real, "mothership").groin_min - 30, abs=0.15)
    assert strat(targ, "drip_and_ship").groin_min == pytest.approx(strat(real, "drip_and_ship").groin_min - 75, abs=0.15)


# ---------------------------------------------------------------------------------------------- p_lvo
def test_p_lvo_monotone_and_anchored_on_handout_numbers():
    table = p_lvo_table()
    assert all(b > a for a, b in zip(table, table[1:]))           # strictly increasing
    assert 0 < table[0] < 0.05 and 0.7 < table[9] < 0.8
    hi, lo = group_probabilities(0.84, 0.73, 0.25)
    assert hi == pytest.approx(0.21 / (0.21 + 0.27 * 0.75)) and lo == pytest.approx(0.04 / (0.04 + 0.73 * 0.75))
    assert p_lvo(7) == pytest.approx(hi) and p_lvo(2) == pytest.approx(lo)
    assert p_lvo(None) is None and p_lvo(12) == p_lvo(9) and p_lvo(-1) == p_lvo(0)
    # monotone for other plausible inputs too (e.g. the original validation 0.85 / 0.68)
    other = p_lvo_table(0.85, 0.68, 0.3)
    assert all(b > a for a, b in zip(other, other[1:]))


def test_decision_reports_p_lvo():
    hs = [H("SU", True, False), H("TC", True, True)]
    d = engine.decide(secs(SU=20, TC=50), lambda a, b: 0.0 if a == b else 1500.0, hs, C, race=6)
    assert d.p_lvo == pytest.approx(p_lvo(6), abs=0.001)
    assert all(s.expected_treatment_min is not None for s in d.strategies)
    assert engine.decide(secs(SU=20, TC=50), lambda a, b: 0.0, hs, C, race=None).p_lvo is None


# -------------------------------------------------------------------------------------- expected mode
# SU 20 min, TC 50 min, transfer 25 min: A needle 50 / groin 20+90+25+45 = 180; B needle 80 / groin 110.
# B saves 70 min to groin, delays the needle by 30 -> break-even p* = 30 / 100 = 0.30 (between RACE 5 and 6).
NET = [H("SU", True, False), H("TC", True, True)]


def net_transfer(a, b):
    return 0.0 if a == b else 25 * 60.0


def test_expected_mode_break_even():
    for race in range(10):
        d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=race, decision_mode="expected")
        a, b = strat(d, "drip_and_ship"), strat(d, "mothership")
        p = p_lvo(race)
        assert a.expected_treatment_min == pytest.approx(p * 180 + (1 - p) * 50, abs=0.06)
        assert b.expected_treatment_min == pytest.approx(p * 110 + (1 - p) * 80, abs=0.06)
        assert d.recommended == ("mothership" if p > 0.30 else "drip_and_ship"), race
        assert d.decision_mode == "expected"
        assert any("p(LVO)" in s for s in d.explanation)


def test_expected_mode_can_go_direct_below_race_threshold_rule_mode_cannot():
    # huge groin saving (A transfer 120 min): p* = 30 / (30 + 190) = 0.14 -> RACE 4 (p 0.17) goes direct
    far = lambda a, b: 0.0 if a == b else 120 * 60.0
    exp = engine.decide(secs(SU=20, TC=50), far, NET, C, race=4, decision_mode="expected")
    rule = engine.decide(secs(SU=20, TC=50), far, NET, C, race=4, decision_mode="rule")
    assert exp.recommended == "mothership" and rule.recommended == "drip_and_ship"


def test_guards_apply_in_both_modes():
    for mode in ("rule", "expected"):
        # lysis possible at the SU only (LKW 200: 250 vs 280 > 270) -> stay for lysis (deliberate deviation)
        d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=9, lkw_minutes_ago=200, decision_mode=mode)
        assert d.recommended == "drip_and_ship" and strat(d, "mothership").needle_min is None, mode
        # RACE unknown -> nearest SU
        assert engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, decision_mode=mode).recommended == "drip_and_ship"


def test_deviation_still_coherent_with_realistic_profile():
    """Realistic profile: going direct must never close a lysis window the nearest SU keeps open."""
    r, _ = load_time_constants(profile="realistic")
    # SU 20 / TC 50 min road (x0.85 -> 17 / 42.5): needle A 47, B 72.5; LKW 210 -> A 257 ok, B 282.5 > 270
    d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, r, race=8, lkw_minutes_ago=210)
    assert d.lysis_possible and d.recommended == "drip_and_ship"
    assert any("4.5 h window" in s for s in d.explanation)
    # 15 min later lysis is impossible at both -> thrombectomy is all that counts -> direct
    d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, r, race=8, lkw_minutes_ago=240)
    assert not d.lysis_possible and d.recommended == "mothership"


# -------------------------------------------------------------------------------------------- helicopter
# Origin at 52.0/11.0. SU ~20 km east, TC ~100 km north. Road: SU 25 min, TC 90 min; transfer SU->TC 85 min.
ORIGIN = (52.0, 11.0)
SU_POS = (52.0, 11.0 + 20 / (111.32 * 0.6157))
TC_POS = (52.0 + 100 / 111.2, 11.0)
HNET = [H("SU", True, False, *SU_POS), H("TC", True, True, *TC_POS)]


def heli_transfer(a, b):
    return 0.0 if a == b else 85 * 60.0


def test_air_leg_formula():
    assert engine.air_minutes(110, C) == pytest.approx(10 + 30 + 5)
    assert engine.air_minutes(0, C) == 15


def test_helicopter_chooses_faster_mode_per_leg():
    km_tc = haversine_km(*ORIGIN, *TC_POS)
    km_tr = haversine_km(*SU_POS, *TC_POS)
    ground = engine.decide(secs(SU=25, TC=90), heli_transfer, HNET, C, race=8, origin=ORIGIN)
    air = engine.decide(secs(SU=25, TC=90), heli_transfer, HNET, C, race=8, origin=ORIGIN, helicopter_available=True)
    ga, gb = strat(ground, "drip_and_ship"), strat(ground, "mothership")
    assert (ga.transport_mode, ga.transfer_mode, gb.transport_mode) == ("ground", "ground", "ground")
    assert ground.helicopter_available is False
    a, b = strat(air, "drip_and_ship"), strat(air, "mothership")
    # SU leg: air 10 + 20/220*60 + 5 = 20.5 vs road 25 -> gain 4.5 < 10 min threshold -> road
    assert a.transport_mode == "ground" and a.drive_to_first_min == 25
    # transfer: air ~42 vs road 85 -> air; TC: air ~42 vs road 90 -> air
    assert a.transfer_mode == "air" and a.transfer_drive_min == pytest.approx(engine.air_minutes(km_tr, C), abs=0.06)
    assert b.transport_mode == "air" and b.drive_to_first_min == pytest.approx(engine.air_minutes(km_tc, C), abs=0.06)
    assert b.ground_drive_to_first_min == 90
    assert b.groin_min == pytest.approx(engine.air_minutes(km_tc, C) + 60, abs=0.06)
    assert air.recommended == "mothership" and air.recommended_transport_mode == "air"
    assert "helicopter" in b.label.lower() and "helicopter" in a.label.lower()
    assert any("helicopter" in s.lower() for s in air.explanation)
    assert 3 <= len(air.explanation) <= 6


def test_helicopter_needs_origin_for_primary_leg():
    d = engine.decide(secs(SU=25, TC=90), heli_transfer, HNET, C, race=8, helicopter_available=True)
    assert strat(d, "mothership").transport_mode == "ground"          # no origin -> no air primary leg
    assert strat(d, "drip_and_ship").transfer_mode == "air"           # hospital coords are known


def test_helicopter_unused_when_road_is_close_enough():
    # TC 11 km: air 10 + 3 + 5 = 18 min vs road 25 -> gain 7 < 10 min threshold -> road
    d = engine.decide(secs(SU=5, TC=25), heli_transfer, [H("SU", True, False, 52.0, 11.05), H("TC", True, True, 52.1, 11.0)],
                      C, race=8, origin=ORIGIN, helicopter_available=True)
    assert {s.transport_mode for s in d.strategies} == {"ground"}
    assert any("not faster than the road" in s for s in d.explanation)


# ------------------------------------------------------------------------------- response / dispatch
def test_response_min_overrides_profile_default_in_dispatch_phase():
    scene = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=7)
    disp = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=7, phase="dispatch", response_min=7)
    for s0, s1 in zip(scene.strategies, disp.strategies):
        assert s1.groin_min == s0.groin_min + 7 + 20
    assert any("7 min response" in s for s in disp.explanation)
    scene2 = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=7, response_min=7)   # ignored on scene
    assert [s.groin_min for s in scene2.strategies] == [s.groin_min for s in scene.strategies]


# --------------------------------------------------------------------------------------------- windows
def test_wake_up_late_window_goes_to_hub_and_flags_advanced_imaging():
    # SHOW-06-like: LKW 499 min at the scene -> no lysis; groin at 499 + 110 = 609 min (> 6 h, < 24 h)
    d = engine.decide(secs(SU=3, TC=50), net_transfer, NET, C, race=8, lkw_minutes_ago=499, onset_known=False)
    assert d.lysis_possible is False and d.recommended == "mothership"
    assert all(s.needle_min is None for s in d.strategies)
    assert strat(d, "mothership").thrombectomy_window == "late"
    assert set(d.flags) >= {engine.FLAG_ONSET_UNKNOWN, engine.FLAG_LYSIS_WINDOW_CLOSED, engine.FLAG_LATE_WINDOW}
    assert any("advanced imaging" in s for s in d.explanation)
    low = engine.decide(secs(SU=3, TC=50), net_transfer, NET, C, race=3, lkw_minutes_ago=499, onset_known=False)
    assert low.recommended == "drip_and_ship"


def test_standard_and_closed_evt_windows():
    d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=8, lkw_minutes_ago=60)
    assert strat(d, "mothership").thrombectomy_window == "standard" and d.flags == []
    d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=8, lkw_minutes_ago=1400)
    assert strat(d, "mothership").thrombectomy_window == "closed" and d.recommended == "drip_and_ship"
    assert engine.FLAG_EVT_WINDOW_CLOSED in d.flags
    d = engine.decide(secs(SU=20, TC=50), net_transfer, NET, C, race=8)
    assert all(s.thrombectomy_window is None for s in d.strategies)


# ------------------------------------------------------------------------------------ extension flag
def test_extension_hospitals_off_by_default_and_switchable(monkeypatch):
    base, ext = cached_hospitals(False), cached_hospitals(True)
    assert len(base) == 14 and not any(h.extension for h in base)
    assert len(ext) == 24 and {h.id for h in ext if h.extension} == {"UEL", "LG", "BS", "NDH", "UKL", "SGL", "UKJ",
                                                                    "GER", "NRP", "POT"}
    assert settings.include_extension_hospitals is False
    assert {h.id for h in service.list_hospitals()} == {h.id for h in base}
    m = get_provider("matrix")
    assert m.available and set(m.matrix.hospital_ids) == {h.id for h in ext}   # matrix covers both sets
    req = DecideRequest(lat=52.8712, lng=11.0874, race=2, lkw_minutes_ago=69)
    assert service.decide(req).nearest_stroke_unit_id == "GA"
    monkeypatch.setattr(settings, "include_extension_hospitals", True)
    assert len(service.list_hospitals()) == 24
    on = service.decide(req)
    assert on.nearest_stroke_unit_id == "UEL"            # Uelzen across the border is closer than Gardelegen
    assert on.routing_provider == "matrix"


# --------------------------------------------------------------------------------- handout scenarios
def test_handout_scenarios_loader():
    rows = load_handout_scenarios()
    assert len(rows) == 208 and [r.case_id for r in rows[:8]] == [f"SHOW-0{i}" for i in range(1, 9)]
    assert sum(r.showcase for r in rows) == 8
    s6 = rows[5]
    assert s6.onset_known is False and s6.onset_to_call_min is None and s6.last_known_well_to_call_min == 470
    assert scene_lkw_minutes(s6, "realistic") == 470 + 9 + 20 and scene_lkw_minutes(s6, "target") == 470 + 9 + 15
    assert all(sum(r.race_items.values()) == r.race_score for r in rows)
    with pytest.raises(ValueError):
        _load(str(HANDOUT_DIR / "ground-truth.csv"))


def test_decide_for_scenario_scene_and_dispatch_agree():
    row = load_handout_scenarios()[0]
    scene = decide_for_scenario(row, "realistic", "rule", "scene")
    disp = decide_for_scenario(row, "realistic", "rule", "dispatch")
    assert decide_request_for_scenario(row, phase="dispatch").response_min == 14
    assert scene.recommended == disp.recommended and scene.recommended_hospital_id == disp.recommended_hospital_id
    for s0, s1 in zip(scene.strategies, disp.strategies):
        assert s0.onset_to_groin_min == pytest.approx(s1.onset_to_groin_min, abs=0.15)
    assert decide_for_scenario("SHOW-01").recommended_transport_mode == "air"
    assert decide_for_scenario("SHOW-01", helicopter=False).helicopter_available is False


@pytest.mark.parametrize("profile", ["target", "realistic"])
@pytest.mark.parametrize("mode", ["rule", "expected"])
def test_all_208_cases_decide(profile, mode):
    hubs = {h.id for h in cached_hospitals() if h.thrombectomy}
    for row in load_handout_scenarios():
        d = decide_for_scenario(row, profile, mode)
        assert d.time_profile == profile and d.decision_mode == mode and d.p_lvo == pytest.approx(p_lvo(row.race_score), abs=0.001)
        assert d.helicopter_available is row.helicopter_available
        assert d.nearest_thrombectomy_id in hubs
        if not row.helicopter_available:
            assert {s.transport_mode for s in d.strategies} == {"ground"}
        if mode == "rule" and row.race_score < 5:
            assert d.recommended == "drip_and_ship"
