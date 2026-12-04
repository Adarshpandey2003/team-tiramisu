"""Ground-truth evaluation (backend/eval/routing_eval.py): scorer on tiny fixtures, routing/ground-truth separation,
determinism, and the sensitivity path matching the official engine path."""
import builtins
import io
import pathlib
from pathlib import Path

import pytest

from app.routing.scenarios import decide_for_scenario, load_handout_scenarios
from app.settings import settings
from eval import routing_eval as ev
from eval.routing_eval import CaseRoute, PolicyOutcome, Truth

APP_DIR = Path(__file__).resolve().parents[1] / "app"


@pytest.fixture(autouse=True)
def _matrix(monkeypatch):
    monkeypatch.setattr(settings, "routing_provider", "matrix")
    monkeypatch.setattr(settings, "include_extension_hospitals", False)


def O(strategy="drip_and_ship", first="SU", tc="HUB", bypass=False, hub=False, extra=0.0, needle=100.0, groin=300.0):
    return PolicyOutcome(strategy=strategy, first_hospital_id=first, thrombectomy_hospital_id=tc, first_is_hub=hub,
                         bypass=bypass, transport_mode="ground", drive_to_first_min=10.0 + extra,
                         extra_to_first_door_min=extra, onset_to_needle_min=needle, onset_to_groin_min=groin)


def route(cid, near, hub, rule=None, exp=None):
    return CaseRoute(case_id=cid, profile="realistic", heli="ground", race=7, p_lvo=0.5, helicopter_available=False,
                     nearest_stroke_unit_id="SU", nearest_hub_id="HUB",
                     outcomes={"always_nearest": near, "always_hub": hub, "race_rule": rule or near,
                               "expected": exp or near})


def T(cid, dx, contra=False):
    lvo = dx == "ischemic_lvo"
    return Truth(case_id=cid, diagnosis=dx, thrombectomy_candidate=lvo,
                 lysis_contraindicated=contra if dx.startswith("ischemic") else None)


NEAR = O()
HUB = O("mothership", first="HUB", bypass=True, hub=True, extra=20.0, needle=120.0, groin=200.0)


@pytest.fixture
def fixture_set():
    routes = [
        route("LVO1", NEAR, HUB, rule=HUB),                                      # rule goes direct: -100 min groin
        route("LVO2", O(groin=400.0, needle=None), O("mothership", "HUB", bypass=True, hub=True, extra=30.0,
                                                     needle=None, groin=330.0)),   # rule stays: late, no lysis
        route("NL1", NEAR, HUB),                                                  # non-LVO, stays local
        route("NL2", O(needle=260.0), O("mothership", "HUB", bypass=True, hub=True, extra=20.0, needle=None,
                                        groin=250.0), rule=O(needle=260.0)),     # hub would lose the lysis window
        route("MIM", NEAR, HUB, rule=HUB),                                       # mimic sent past its unit
        route("TIA", NEAR, HUB),
        route("ICH", NEAR, HUB, rule=HUB),                                       # bleed at a hub
    ]
    truth = {"LVO1": T("LVO1", "ischemic_lvo"), "LVO2": T("LVO2", "ischemic_lvo", contra=True),
             "NL1": T("NL1", "ischemic_non_lvo"), "NL2": T("NL2", "ischemic_non_lvo"),
             "MIM": T("MIM", "mimic"), "TIA": T("TIA", "tia"), "ICH": T("ICH", "hemorrhage")}
    return routes, truth


# ------------------------------------------------------------------------------------------- scorer
def test_lvo_metrics(fixture_set):
    routes, truth = fixture_set
    near = ev.score_policy(routes, truth, "always_nearest")["lvo"]
    rule = ev.score_policy(routes, truth, "race_rule")["lvo"]
    hub = ev.score_policy(routes, truth, "always_hub")["lvo"]
    assert near["n"] == rule["n"] == 2
    assert near["onset_to_groin"] == {"mean": 350.0, "median": 350.0}
    assert rule["onset_to_groin"] == {"mean": 300.0, "median": 300.0}
    assert (near["groin_within_6h"], rule["groin_within_6h"], hub["groin_within_6h"]) == (1, 1, 2)
    assert rule["groin_within_24h"] == 2 and rule["pct_groin_within_24h"] == 100.0
    sv = rule["groin_saving_vs_nearest"]
    assert (sv["mean"], sv["faster"], sv["slower"], sv["faster_by_30_plus"], sv["mean_if_faster"]) == (50.0, 1, 0, 1, 100.0)
    assert rule["sent_direct_to_hub"] == 1
    # LVO2 is contraindicated: only LVO1 counts for the needle
    assert rule["lysable_n"] == 1 and rule["lysed_within_4_5h"] == 1 and rule["onset_to_needle"]["median"] == 120.0


def test_non_lvo_metrics_and_lysis_lost(fixture_set):
    routes, truth = fixture_set
    rule = ev.score_policy(routes, truth, "race_rule")["non_lvo_lysable"]
    hub = ev.score_policy(routes, truth, "always_hub")["non_lvo_lysable"]
    assert rule["n"] == 2 and rule["lysed_within_4_5h"] == 2 and rule["lysis_lost_vs_nearest"] == 0
    assert rule["needle_delay_vs_nearest"]["mean"] == 0.0 and rule["needle_delay_vs_nearest"]["delayed"] == 0
    assert hub["lysed_within_4_5h"] == 1 and hub["pct_lysed_within_4_5h"] == 50.0
    assert hub["lysis_lost_vs_nearest"] == 1
    assert hub["needle_delay_vs_nearest"] == {"mean": 20.0, "median": 20.0, "max": 20.0, "delayed": 2}


def test_cost_side_counts_bypasses(fixture_set):
    routes, truth = fixture_set
    cost = ev.score_policy(routes, truth, "race_rule")["cost"]
    assert cost["mimic"] == {"n": 1, "bypassed": 1, "extra_to_first_door": {"mean": 20.0, "median": 20.0},
                             "extra_if_bypassed": {"mean": 20.0, "median": 20.0}, "first_door_is_hub": 1}
    assert cost["tia"]["bypassed"] == 0
    assert cost["hemorrhage"]["bypassed"] == 1 and cost["hemorrhage"]["first_door_is_hub"] == 1
    assert cost["mimic_or_tia"]["n"] == 2 and cost["mimic_or_tia"]["bypassed"] == 1
    assert cost["mimic_or_tia"]["extra_to_first_door"]["mean"] == 10.0
    assert ev.score_policy(routes, truth, "always_nearest")["cost"]["mimic_or_tia"]["bypassed"] == 0


def test_oracle_uses_the_faster_groin_only_for_lvo(fixture_set):
    routes, truth = fixture_set
    by = {r.case_id: r for r in routes}
    assert ev.outcome_for(by["LVO1"], ev.ORACLE, truth["LVO1"]).strategy == "mothership"
    assert ev.outcome_for(by["MIM"], ev.ORACLE, truth["MIM"]).strategy == "drip_and_ship"
    assert ev.outcome_for(by["NL1"], ev.ORACLE, truth["NL1"]).strategy == "drip_and_ship"


def test_outcome_proxy():
    assert ev.benefit_evt(0) == 1.0 and ev.benefit_evt(180) == 0.5 and ev.benefit_evt(400) == 0.0
    assert ev.benefit_lysis(135) == 0.5 and ev.benefit_lysis(None) == 0.0 and ev.benefit_lysis(300) == 0.0


def test_proxy_in_score(fixture_set):
    routes, truth = fixture_set
    p = ev.score_policy(routes, truth, "always_nearest")["outcome_proxy"]
    lvo = (ev.benefit_evt(300) + ev.benefit_evt(400)) / 2
    nl = (ev.benefit_lysis(100) + ev.benefit_lysis(260)) / 2
    assert p["n"] == 4 and p["lvo"] == round(lvo, 3) and p["non_lvo_lysable"] == round(nl, 3)
    assert p["combined"] == round((ev.benefit_evt(300) + ev.benefit_evt(400) + ev.benefit_lysis(100)
                                   + ev.benefit_lysis(260)) / 4, 3)


def test_race_confusion():
    rows = load_handout_scenarios()[:8]
    truth = ev.load_ground_truth()
    c = ev.race_confusion(rows, truth)
    assert c["tp"] + c["fp"] + c["fn"] + c["tn"] == 8
    assert c["fp"] == 2          # SHOW-07 mimic (RACE 6) and SHOW-08 bleed (RACE 8)


# ------------------------------------------------------------------------------------------- separation
def test_routing_phase_never_opens_ground_truth(monkeypatch):
    opened: list[str] = []

    def spy(orig):
        def wrapper(file, *a, **kw):
            opened.append(str(file))
            return orig(file, *a, **kw)
        return wrapper

    def path_spy(orig):
        def wrapper(self, *a, **kw):
            opened.append(str(self))
            return orig(self, *a, **kw)
        return wrapper

    monkeypatch.setattr(builtins, "open", spy(builtins.open))
    monkeypatch.setattr(io, "open", spy(io.open))
    monkeypatch.setattr(pathlib.Path, "open", path_spy(pathlib.Path.open))
    rows = load_handout_scenarios()
    for h in ev.HELI_SETTINGS:
        ev.route_all(rows[:12], "realistic", h)
    ev.route_all(rows[:12], "target", "case", {"door_in_door_out_min": 90.0})
    assert not [f for f in opened if "ground-truth" in f or "ground_truth" in f]
    # the spy works: the scorer does open it
    ev.load_ground_truth()
    assert any("ground-truth" in f for f in opened)


def test_app_code_never_references_the_ground_truth_file():
    """Only docstrings mention the file name; no app module loads it or imports the scorer."""
    for py in APP_DIR.rglob("*.py"):
        text = py.read_text(encoding="utf-8")
        assert "ground-truth.json" not in text and "GROUND_TRUTH" not in text, py
        assert "load_ground_truth" not in text and "routing_eval" not in text, py
        for line in text.splitlines():
            if "ground-truth.csv" in line:
                assert "never read" in line or "NOT fitted" in line, (py, line)


# ------------------------------------------------------------------------------------------- engine consistency
def test_policies_are_read_off_the_engine():
    for row in load_handout_scenarios()[:8]:
        r = ev.route_case(row, "realistic", "case")
        d_rule = decide_for_scenario(row, "realistic", "rule")
        d_exp = decide_for_scenario(row, "realistic", "expected")
        a, b = d_rule.strategies
        assert r.outcomes["always_nearest"].onset_to_groin_min == a.onset_to_groin_min
        assert r.outcomes["always_hub"].onset_to_groin_min == b.onset_to_groin_min
        assert r.outcomes["race_rule"].strategy == d_rule.recommended
        assert r.outcomes["race_rule"].first_hospital_id == d_rule.recommended_hospital_id
        assert r.outcomes["expected"].first_hospital_id == d_exp.recommended_hospital_id
        assert r.outcomes["always_nearest"].bypass is False


def test_override_path_matches_official_path_with_default_values():
    """The sensitivity runs call engine.decide directly; with the default value they must equal decide_for_scenario."""
    rows = load_handout_scenarios()[:8]
    for row in rows:
        for heli in ev.HELI_SETTINGS:
            base = ev.route_case(row, "realistic", heli)
            same = ev.route_case(row, "realistic", heli, {"door_in_door_out_min": 120.0})
            assert base.outcomes == same.outcomes


def test_dido_override_changes_drip_and_ship_only():
    row = load_handout_scenarios()[0]          # SHOW-01, GA -> KMD transfer exists
    base = ev.route_case(row, "realistic", "ground")
    fast = ev.route_case(row, "realistic", "ground", {"door_in_door_out_min": 60.0})
    assert fast.outcomes["always_nearest"].onset_to_groin_min == pytest.approx(
        base.outcomes["always_nearest"].onset_to_groin_min - 60.0, abs=0.11)
    assert fast.outcomes["always_hub"] == base.outcomes["always_hub"]


# ------------------------------------------------------------------------------------------- full run
def test_evaluation_is_deterministic():
    rows = load_handout_scenarios()[:8]
    truth = ev.load_ground_truth()
    a = ev.evaluate(rows, truth, with_sensitivity=False)
    b = ev.evaluate(rows, truth, with_sensitivity=False)
    assert a.to_json() == b.to_json()
    assert len(a.show_cases) == 8 and len(a.cases) == 8 * len(ev.PROFILES) * len(ev.HELI_SETTINGS)
    assert "SHOW-07" in ev.render_markdown(a)


def test_full_run_invariants():
    res = ev.evaluate(with_sensitivity=False)
    assert res.meta["cases"] == 208 and res.meta["diagnoses"]["ischemic_lvo"] == 61
    for p in ev.PROFILES:
        for h in ev.HELI_SETTINGS:
            s = res.summary[p][h]
            for pol in ev.POLICIES:
                # no policy makes an LVO patient slower to groin than the nearest-unit baseline
                assert s[pol]["lvo"]["groin_saving_vs_nearest"]["slower"] == 0
            # our modes never close a lysis window that the nearest unit keeps open
            assert s["race_rule"]["non_lvo_lysable"]["lysis_lost_vs_nearest"] == 0
            assert s["expected"]["non_lvo_lysable"]["lysis_lost_vs_nearest"] == 0
            assert s["always_nearest"]["cost"]["mimic_or_tia"]["bypassed"] == 0
    show = {r["case_id"]: r for r in res.show_cases}
    assert show["SHOW-07"]["diagnosis"] == "mimic"
    assert show["SHOW-07"]["settings"]["realistic/case"]["race_rule"]["bypass"] is True
    s1 = show["SHOW-01"]["settings"]
    assert s1["realistic/case"]["race_rule"]["strategy"] == "mothership"
    assert s1["realistic/ground"]["race_rule"]["strategy"] == "drip_and_ship"


def test_cli_writes_both_files(tmp_path):
    js, md = tmp_path / "r.json", tmp_path / "e.md"
    assert ev.main(["--json-out", str(js), "--md-out", str(md), "--no-sensitivity"]) == 0
    assert js.read_text(encoding="utf-8").startswith("{") and "## Headline numbers" in md.read_text(encoding="utf-8")
