"""Ground-truth evaluation of the routing policies on the 208 handout cases (deterministic, offline).

Usage (from backend/):
    .venv/Scripts/python eval/routing_eval.py                 # writes docs/evaluation.md + eval/results/routing_eval.json
    .venv/Scripts/python eval/routing_eval.py --no-write      # print the headline numbers only

Two strictly separated phases:

1. ROUTING (`route_case`, `route_all`): every case is decided by the engine from what the crew knows on scene
   (`app.routing.scenarios.decide_for_scenario`, matrix provider, phase "scene"). Four policies are read off the
   engine's Decision, never re-computed:
       always_nearest = strategy A (nearest stroke unit, drip-and-ship; today's rule of thumb)
       always_hub     = strategy B (mothership for everyone)
       race_rule      = Decision.recommended in mode "rule" (our default)
       expected       = Decision.recommended in mode "expected"
   This phase never opens ground-truth.json (tested).
2. SCORING (`score_policy`, `evaluate`): pure functions over the routed outcomes + the CT ground truth.

A hindsight "oracle" row (LVO -> whichever strategy reaches groin first, everyone else -> nearest unit) is computed in
the scorer as an upper bound. It uses the ground truth and is a reference, not a policy.
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.routing import engine  # noqa: E402
from app.routing.config import load_time_constants  # noqa: E402
from app.routing.models import Decision  # noqa: E402
from app.routing.provider import cached_hospitals, effective_provider_name, get_provider  # noqa: E402
from app.routing.scenarios import (HANDOUT_DIR, HandoutScenario, decide_for_scenario,  # noqa: E402
                                   decide_request_for_scenario, load_handout_scenarios)
from app.settings import settings  # noqa: E402

GROUND_TRUTH_FILE = HANDOUT_DIR / "ground-truth.json"
RESULTS_JSON = Path(__file__).resolve().parent / "results" / "routing_eval.json"
REPORT_MD = REPO_DIR / "docs" / "evaluation.md"

POLICIES: tuple[str, ...] = ("always_nearest", "always_hub", "race_rule", "expected")
ORACLE = "oracle"
PROFILES: tuple[str, ...] = ("realistic", "target")
HELI_SETTINGS: tuple[str, ...] = ("case", "ground")    # case = per-case helicopter_available, ground = never fly
LYSIS_WINDOW_MIN = 270.0
EVT_STANDARD_MIN = 360.0
EVT_EXTENDED_MIN = 1440.0
COST_DIAGNOSES: tuple[str, ...] = ("hemorrhage", "mimic", "tia", "ischemic_non_lvo")
SENSITIVITY: dict[str, tuple[float, ...]] = {
    "door_in_door_out_min": (60, 90, 120),
    "max_needle_delay_min": (15, 30, 45, 60),
    "helicopter_min_gain_min": (0, 10, 20),
}
SENSITIVITY_POLICIES: dict[str, tuple[str, ...]] = {          # policies whose routing the parameter can change
    "door_in_door_out_min": POLICIES,
    "max_needle_delay_min": ("race_rule",),                  # the cap exists only in rule mode
    "helicopter_min_gain_min": ("always_nearest", "always_hub", "race_rule", "expected"),
}
POLICY_LABEL = {"always_nearest": "always nearest unit", "always_hub": "always hub", "race_rule": "**RACE rule (ours)**",
                "expected": "expected-time mode", ORACLE: "_oracle (hindsight)_"}


# ============================================================================================ routing phase
@dataclass(frozen=True)
class PolicyOutcome:
    """Where one policy sends one case, with the engine's times (minutes since onset / last-known-well)."""
    strategy: str                          # drip_and_ship | mothership
    first_hospital_id: str
    thrombectomy_hospital_id: str
    first_is_hub: bool                     # first hospital does thrombectomy
    bypass: bool                           # first hospital != nearest stroke unit (drove past it)
    transport_mode: str | None
    drive_to_first_min: float
    extra_to_first_door_min: float         # vs always_nearest (= extra minutes to the needle: same DTN everywhere)
    onset_to_needle_min: float | None      # None = 4.5 h window closed on arrival there
    onset_to_groin_min: float


@dataclass(frozen=True)
class CaseRoute:
    case_id: str
    profile: str
    heli: str                              # "case" | "ground"
    race: int
    p_lvo: float | None
    helicopter_available: bool             # what the engine was allowed to use
    nearest_stroke_unit_id: str
    nearest_hub_id: str
    outcomes: dict[str, PolicyOutcome]


def _hub_ids() -> frozenset[str]:
    return frozenset(h.id for h in cached_hospitals() if h.thrombectomy)


def _decide(row: HandoutScenario, profile: str, mode: str, helicopter: bool | None,
            overrides: Mapping[str, float] | None = None) -> Decision:
    """Engine decision for one case. Without overrides this IS decide_for_scenario; with overrides (sensitivity runs)
    the same request goes to engine.decide with the profile's constants patched (e.g. DIDO 60/90/120)."""
    if not overrides:
        return decide_for_scenario(row, profile, mode, "scene", helicopter)
    c, version = load_time_constants(profile=profile)
    c = c.model_copy(update=dict(overrides))
    req = decide_request_for_scenario(row, profile, mode, "scene", helicopter)
    provider = get_provider(settings.routing_provider)
    tag = ",".join(f"{k}={v:g}" for k, v in sorted(overrides.items()))
    return engine.decide(provider.durations_to_hospitals(req.lat, req.lng), provider.transfer, cached_hospitals(), c,
                         race=req.race, lkw_minutes_ago=req.lkw_minutes_ago, anticoagulants=req.anticoagulants,
                         phase=req.phase, constants_version=f"{version}+{tag}",
                         routing_provider=effective_provider_name(provider), response_min=req.response_min,
                         origin=(req.lat, req.lng), helicopter_available=req.helicopter_available,
                         decision_mode=mode, onset_known=req.onset_known)


def _outcome(d: Decision, key: str, hubs: frozenset[str]) -> PolicyOutcome:
    a = d.strategies[0]
    s = next(x for x in d.strategies if x.key == key)
    if s.onset_to_groin_min is None:       # handout cases always have a last-known-well
        raise ValueError("case without last-known-well cannot be scored")
    return PolicyOutcome(
        strategy=s.key, first_hospital_id=s.first_hospital_id, thrombectomy_hospital_id=s.thrombectomy_hospital_id,
        first_is_hub=s.first_hospital_id in hubs, bypass=s.first_hospital_id != a.first_hospital_id,
        transport_mode=s.transport_mode, drive_to_first_min=s.drive_to_first_min,
        extra_to_first_door_min=round(s.drive_to_first_min - a.drive_to_first_min, 1),
        onset_to_needle_min=s.onset_to_needle_min, onset_to_groin_min=s.onset_to_groin_min)


def route_case(row: HandoutScenario, profile: str, heli: str,
               overrides: Mapping[str, float] | None = None) -> CaseRoute:
    """Routing phase for one case: four policies from two engine decisions (rule + expected). No ground truth."""
    helicopter = None if heli == "case" else False
    hubs = _hub_ids()
    d_rule = _decide(row, profile, "rule", helicopter, overrides)
    d_exp = _decide(row, profile, "expected", helicopter, overrides)
    outcomes = {
        "always_nearest": _outcome(d_rule, "drip_and_ship", hubs),
        "always_hub": _outcome(d_rule, "mothership", hubs),
        "race_rule": _outcome(d_rule, d_rule.recommended, hubs),
        "expected": _outcome(d_exp, d_exp.recommended, hubs),
    }
    return CaseRoute(case_id=row.case_id, profile=profile, heli=heli, race=row.race_score, p_lvo=d_rule.p_lvo,
                     helicopter_available=bool(d_rule.helicopter_available),
                     nearest_stroke_unit_id=d_rule.nearest_stroke_unit_id,
                     nearest_hub_id=d_rule.nearest_thrombectomy_id, outcomes=outcomes)


def route_all(rows: Iterable[HandoutScenario], profile: str, heli: str,
              overrides: Mapping[str, float] | None = None) -> list[CaseRoute]:
    return [route_case(r, profile, heli, overrides) for r in rows]


# ============================================================================================ scoring phase
@dataclass(frozen=True)
class Truth:
    case_id: str
    diagnosis: str                         # ischemic_lvo | ischemic_non_lvo | hemorrhage | tia | mimic
    thrombectomy_candidate: bool
    lysis_contraindicated: bool | None     # None for non-ischemic diagnoses
    occlusion_site: str | None = None
    mimic_type: str | None = None
    note: str | None = None

    @property
    def lysable_ischemic(self) -> bool:
        return self.diagnosis.startswith("ischemic") and self.lysis_contraindicated is False


def load_ground_truth(path: Path = GROUND_TRUTH_FILE) -> dict[str, Truth]:
    """Scorer only. Routing code must never call this."""
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = data["ground_truth"] if isinstance(data, dict) else data
    return {r["case_id"]: Truth(case_id=r["case_id"], diagnosis=r["final_diagnosis"],
                                thrombectomy_candidate=bool(r["thrombectomy_candidate"]),
                                lysis_contraindicated=r.get("thrombolysis_contraindicated"),
                                occlusion_site=r.get("occlusion_site"), mimic_type=r.get("mimic_type"),
                                note=r.get("note"))
            for r in rows}


def benefit_evt(onset_to_groin: float) -> float:
    """Outcome proxy (primer S3): thrombectomy benefit decays linearly from 1 at onset to 0 at the 6 h standard
    window (late-window treatment gets 0 here: conservative, it needs advanced-imaging selection)."""
    return max(0.0, 1.0 - onset_to_groin / EVT_STANDARD_MIN)


def benefit_lysis(onset_to_needle: float | None) -> float:
    """Outcome proxy (primer S3): thrombolysis benefit decays linearly from 1 at onset to 0 at 4.5 h."""
    return 0.0 if onset_to_needle is None else max(0.0, 1.0 - onset_to_needle / LYSIS_WINDOW_MIN)


def _r(x: float | None, nd: int = 1) -> float | None:
    return None if x is None else round(x, nd)


def _stats(xs: Sequence[float]) -> dict[str, float | None]:
    if not xs:
        return {"mean": None, "median": None}
    return {"mean": _r(statistics.fmean(xs)), "median": _r(statistics.median(xs))}


def _pct(k: int, n: int) -> float | None:
    return None if n == 0 else round(100.0 * k / n, 1)


def _oracle(route: CaseRoute, truth: Truth) -> PolicyOutcome:
    a, b = route.outcomes["always_nearest"], route.outcomes["always_hub"]
    if truth.thrombectomy_candidate and b.onset_to_groin_min < a.onset_to_groin_min:
        return b
    return a


def outcome_for(route: CaseRoute, policy: str, truth: Truth) -> PolicyOutcome:
    return _oracle(route, truth) if policy == ORACLE else route.outcomes[policy]


def score_policy(routes: Sequence[CaseRoute], truth: Mapping[str, Truth], policy: str) -> dict[str, Any]:
    """All metrics of one policy over a routed case set (one profile x helicopter setting)."""
    def out(r: CaseRoute) -> PolicyOutcome:
        return outcome_for(r, policy, truth[r.case_id])

    # ---- LVO (thrombectomy candidates)
    lvo = [r for r in routes if truth[r.case_id].thrombectomy_candidate]
    groin = [out(r).onset_to_groin_min for r in lvo]
    saving = [r.outcomes["always_nearest"].onset_to_groin_min - out(r).onset_to_groin_min for r in lvo]
    lvo_lysable = [r for r in lvo if truth[r.case_id].lysable_ischemic]
    lvo_needles = [out(r).onset_to_needle_min for r in lvo_lysable if out(r).onset_to_needle_min is not None]
    lvo_m = {
        "n": len(lvo),
        "onset_to_groin": _stats(groin),
        "groin_within_6h": sum(g <= EVT_STANDARD_MIN for g in groin),
        "pct_groin_within_6h": _pct(sum(g <= EVT_STANDARD_MIN for g in groin), len(lvo)),
        "groin_within_24h": sum(g <= EVT_EXTENDED_MIN for g in groin),
        "pct_groin_within_24h": _pct(sum(g <= EVT_EXTENDED_MIN for g in groin), len(lvo)),
        "groin_saving_vs_nearest": {**_stats(saving), "faster": sum(s > 0 for s in saving),
                                    "slower": sum(s < 0 for s in saving),
                                    "faster_by_30_plus": sum(s >= 30 for s in saving),
                                    "mean_if_faster": _stats([s for s in saving if s > 0])["mean"]},
        "sent_direct_to_hub": sum(out(r).strategy == "mothership" and out(r).bypass for r in lvo),
        "lysable_n": len(lvo_lysable),
        "lysed_within_4_5h": len(lvo_needles),
        "onset_to_needle": _stats(lvo_needles),
    }

    # ---- ischemic non-LVO, thrombolysis not contraindicated
    nl = [r for r in routes if truth[r.case_id].diagnosis == "ischemic_non_lvo" and truth[r.case_id].lysable_ischemic]
    needles = [out(r).onset_to_needle_min for r in nl if out(r).onset_to_needle_min is not None]
    delay = [out(r).extra_to_first_door_min for r in nl]
    lost = sum(r.outcomes["always_nearest"].onset_to_needle_min is not None and out(r).onset_to_needle_min is None
               for r in nl)
    nl_m = {
        "n": len(nl),
        "lysed_within_4_5h": len(needles),
        "pct_lysed_within_4_5h": _pct(len(needles), len(nl)),
        "onset_to_needle": _stats(needles),
        "needle_delay_vs_nearest": {**_stats(delay), "max": _r(max(delay)) if delay else None,
                                    "delayed": sum(d > 0 for d in delay)},
        "lysis_lost_vs_nearest": lost,
    }

    # ---- cost side: patients who gain nothing from a hub (and hemorrhage, which may gain neurosurgery)
    cost: dict[str, Any] = {}
    for dx in COST_DIAGNOSES:
        rs = [r for r in routes if truth[r.case_id].diagnosis == dx]
        extra = [out(r).extra_to_first_door_min for r in rs]
        byp = [out(r).extra_to_first_door_min for r in rs if out(r).bypass]
        cost[dx] = {"n": len(rs), "bypassed": len(byp), "extra_to_first_door": _stats(extra),
                    "extra_if_bypassed": _stats(byp), "first_door_is_hub": sum(out(r).first_is_hub for r in rs)}
    no_gain = [r for r in routes if truth[r.case_id].diagnosis in ("mimic", "tia")]
    cost["mimic_or_tia"] = {"n": len(no_gain), "bypassed": sum(out(r).bypass for r in no_gain),
                            "extra_to_first_door": _stats([out(r).extra_to_first_door_min for r in no_gain])}

    # ---- outcome proxy: LVO by onset->groin, lysable non-LVO by onset->needle (equal weights)
    b_lvo = [benefit_evt(g) for g in groin]
    b_nl = [benefit_lysis(out(r).onset_to_needle_min) for r in nl]
    proxy = {"lvo": _r(statistics.fmean(b_lvo), 3) if b_lvo else None,
             "non_lvo_lysable": _r(statistics.fmean(b_nl), 3) if b_nl else None,
             "combined": _r(statistics.fmean(b_lvo + b_nl), 3) if (b_lvo or b_nl) else None,
             "n": len(b_lvo) + len(b_nl)}
    load = {"n": len(routes), "bypassed": sum(out(r).bypass for r in routes),
            "first_door_is_hub": sum(out(r).first_is_hub for r in routes)}
    return {"lvo": lvo_m, "non_lvo_lysable": nl_m, "cost": cost, "outcome_proxy": proxy, "all_cases": load}


def race_confusion(rows: Iterable[HandoutScenario], truth: Mapping[str, Truth], threshold: int = 5) -> dict[str, Any]:
    """RACE >= threshold as an LVO test on the given cases (context for the cost side)."""
    tp = fp = fn = tn = 0
    for r in rows:
        pos, lvo = r.race_score >= threshold, truth[r.case_id].thrombectomy_candidate
        tp += pos and lvo
        fp += pos and not lvo
        fn += (not pos) and lvo
        tn += (not pos) and not lvo
    return {"threshold": threshold, "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "sensitivity": _r(tp / (tp + fn), 3) if tp + fn else None,
            "specificity": _r(tn / (tn + fp), 3) if tn + fp else None,
            "ppv": _r(tp / (tp + fp), 3) if tp + fp else None}


# ============================================================================================ full run
@dataclass
class EvalResult:
    meta: dict[str, Any]
    summary: dict[str, dict[str, dict[str, Any]]]               # profile -> heli -> policy -> metrics
    sensitivity: list[dict[str, Any]]
    show_cases: list[dict[str, Any]]
    cases: list[dict[str, Any]]
    headline: dict[str, Any] = field(default_factory=dict)

    def to_json(self) -> str:
        """Stable JSON: sorted keys, one line per routed case (diff-friendly, ~1 MB instead of ~1.6 MB)."""
        d = asdict(self)
        cases = d.pop("cases")
        head = json.dumps(d, indent=1, sort_keys=True, ensure_ascii=False)
        lines = ",\n".join("  " + json.dumps(c, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
                           for c in cases)
        return head[:-2] + ',\n "cases": [\n' + lines + "\n ]\n}"


def _case_record(route: CaseRoute, t: Truth) -> dict[str, Any]:
    return {"case_id": route.case_id, "profile": route.profile, "heli": route.heli, "race": route.race,
            "p_lvo": route.p_lvo, "diagnosis": t.diagnosis, "lysis_contraindicated": t.lysis_contraindicated,
            "helicopter_available": route.helicopter_available,
            "nearest_stroke_unit_id": route.nearest_stroke_unit_id, "nearest_hub_id": route.nearest_hub_id,
            "policies": {p: asdict(o) for p, o in route.outcomes.items()}}


def _show_record(row: HandoutScenario, routes: Mapping[str, CaseRoute], t: Truth) -> dict[str, Any]:
    rec: dict[str, Any] = {"case_id": row.case_id, "title": row.title, "story": row.story, "race": row.race_score,
                           "helicopter_available": row.helicopter_available, "diagnosis": t.diagnosis,
                           "mimic_type": t.mimic_type, "occlusion_site": t.occlusion_site,
                           "lysis_contraindicated": t.lysis_contraindicated, "note": t.note, "settings": {}}
    for key, route in routes.items():
        rec["p_lvo"] = route.p_lvo
        rec["settings"][key] = {p: asdict(o) for p, o in route.outcomes.items()}
    return rec


def _sensitivity(rows: Sequence[HandoutScenario], truth: Mapping[str, Truth], profile: str = "realistic",
                 heli: str = "case") -> list[dict[str, Any]]:
    base_c, _ = load_time_constants(profile=profile)
    out: list[dict[str, Any]] = []
    for param, values in SENSITIVITY.items():
        for v in values:
            routes = route_all(rows, profile, heli, {param: float(v)})
            row: dict[str, Any] = {"parameter": param, "value": v, "profile": profile, "heli": heli,
                                   "is_default": float(getattr(base_c, param)) == float(v), "policies": {}}
            for p in POLICIES:
                s = score_policy(routes, truth, p)
                row["policies"][p] = {
                    "lvo_median_onset_to_groin": s["lvo"]["onset_to_groin"]["median"],
                    "lvo_mean_saving_vs_nearest": s["lvo"]["groin_saving_vs_nearest"]["mean"],
                    "lvo_pct_within_6h": s["lvo"]["pct_groin_within_6h"],
                    "non_lvo_mean_needle_delay": s["non_lvo_lysable"]["needle_delay_vs_nearest"]["mean"],
                    "non_lvo_lysis_lost": s["non_lvo_lysable"]["lysis_lost_vs_nearest"],
                    "mimic_tia_bypassed": s["cost"]["mimic_or_tia"]["bypassed"],
                    "proxy_combined": s["outcome_proxy"]["combined"],
                }
            out.append(row)
    return out


def _headline(summary: Mapping[str, Any]) -> dict[str, Any]:
    s = summary["realistic"]["case"]
    near, rule, exp = s["always_nearest"], s["race_rule"], s["expected"]
    return {
        "setting": "realistic profile, per-case helicopter availability",
        "lvo_n": rule["lvo"]["n"],
        "lvo_median_groin_nearest": near["lvo"]["onset_to_groin"]["median"],
        "lvo_median_groin_rule": rule["lvo"]["onset_to_groin"]["median"],
        "lvo_median_groin_cut_rule": _r(near["lvo"]["onset_to_groin"]["median"] - rule["lvo"]["onset_to_groin"]["median"]),
        "lvo_mean_saving_rule": rule["lvo"]["groin_saving_vs_nearest"]["mean"],
        "lvo_faster_rule": rule["lvo"]["groin_saving_vs_nearest"]["faster"],
        "lvo_mean_saving_if_faster_rule": rule["lvo"]["groin_saving_vs_nearest"]["mean_if_faster"],
        "lvo_slower_rule": rule["lvo"]["groin_saving_vs_nearest"]["slower"],
        "lvo_within_6h_nearest": near["lvo"]["groin_within_6h"],
        "lvo_within_6h_rule": rule["lvo"]["groin_within_6h"],
        "lvo_median_groin_expected": exp["lvo"]["onset_to_groin"]["median"],
        "lvo_mean_saving_expected": exp["lvo"]["groin_saving_vs_nearest"]["mean"],
        "non_lvo_n": rule["non_lvo_lysable"]["n"],
        "non_lvo_mean_delay_rule": rule["non_lvo_lysable"]["needle_delay_vs_nearest"]["mean"],
        "non_lvo_max_delay_rule": rule["non_lvo_lysable"]["needle_delay_vs_nearest"]["max"],
        "non_lvo_delayed_rule": rule["non_lvo_lysable"]["needle_delay_vs_nearest"]["delayed"],
        "non_lvo_lysis_lost_rule": rule["non_lvo_lysable"]["lysis_lost_vs_nearest"],
        "non_lvo_mean_delay_expected": exp["non_lvo_lysable"]["needle_delay_vs_nearest"]["mean"],
        "non_lvo_mean_delay_hub": s["always_hub"]["non_lvo_lysable"]["needle_delay_vs_nearest"]["mean"],
        "mimic_tia_n": rule["cost"]["mimic_or_tia"]["n"],
        "mimic_tia_bypassed_rule": rule["cost"]["mimic_or_tia"]["bypassed"],
        "mimic_tia_bypassed_expected": exp["cost"]["mimic_or_tia"]["bypassed"],
        "mimic_tia_bypassed_hub": s["always_hub"]["cost"]["mimic_or_tia"]["bypassed"],
        "mimic_tia_mean_extra_if_bypassed_rule": _stats(
            [x for x in (rule["cost"]["mimic"]["extra_if_bypassed"]["mean"], rule["cost"]["tia"]["extra_if_bypassed"]["mean"])
             if x is not None])["mean"],
        "rule_bypassed_total": rule["all_cases"]["bypassed"],
        "rule_bypassed_by_diagnosis": {"ischemic_lvo": rule["lvo"]["sent_direct_to_hub"],
                                       **{dx: rule["cost"][dx]["bypassed"] for dx in COST_DIAGNOSES}},
        "hub_first_nearest": near["all_cases"]["first_door_is_hub"],
        "hub_first_rule": rule["all_cases"]["first_door_is_hub"],
        "hub_first_expected": exp["all_cases"]["first_door_is_hub"],
        "hub_first_hub": s["always_hub"]["all_cases"]["first_door_is_hub"],
        "proxy_nearest": near["outcome_proxy"]["combined"],
        "proxy_rule": rule["outcome_proxy"]["combined"],
        "proxy_expected": exp["outcome_proxy"]["combined"],
        "proxy_hub": s["always_hub"]["outcome_proxy"]["combined"],
        "proxy_oracle": s[ORACLE]["outcome_proxy"]["combined"],
    }


def evaluate(rows: Sequence[HandoutScenario] | None = None, truth: Mapping[str, Truth] | None = None,
             with_sensitivity: bool = True) -> EvalResult:
    rows = list(rows if rows is not None else load_handout_scenarios())
    # routing phase first, with no ground truth in scope
    routed = {(p, h): route_all(rows, p, h) for p in PROFILES for h in HELI_SETTINGS}
    # scoring phase
    truth = truth if truth is not None else load_ground_truth()
    missing = [r.case_id for r in rows if r.case_id not in truth]
    if missing:
        raise KeyError(f"no ground truth for {missing[:5]}")
    summary: dict[str, dict[str, dict[str, Any]]] = {}
    for (p, h), routes in routed.items():
        summary.setdefault(p, {})[h] = {pol: score_policy(routes, truth, pol) for pol in (*POLICIES, ORACLE)}
    cases = [_case_record(r, truth[r.case_id]) for (p, h), routes in routed.items() for r in routes]
    by_id = {(p, h): {r.case_id: r for r in routes} for (p, h), routes in routed.items()}
    show = [_show_record(row, {f"{p}/{h}": by_id[(p, h)][row.case_id] for p in PROFILES for h in HELI_SETTINGS},
                         truth[row.case_id]) for row in rows if row.showcase]
    provider = get_provider(settings.routing_provider)
    meta = {
        "cases": len(rows), "showcase_cases": sum(r.showcase for r in rows),
        "routing_provider": effective_provider_name(provider),
        "include_extension_hospitals": bool(settings.include_extension_hospitals),
        "constants_version": {p: load_time_constants(profile=p)[1] for p in PROFILES},
        "phase": "scene", "policies": list(POLICIES), "reference": ORACLE,
        "diagnoses": {dx: sum(truth[r.case_id].diagnosis == dx for r in rows)
                      for dx in ("ischemic_lvo", "ischemic_non_lvo", "hemorrhage", "tia", "mimic")},
        "lysis_contraindicated": sum(bool(truth[r.case_id].lysis_contraindicated) for r in rows),
        "helicopter_available_cases": sum(r.helicopter_available for r in rows),
        "race_ge_5_as_lvo_test": race_confusion(rows, truth),
        "outcome_proxy": "LVO: max(0, 1 - onset_to_groin/360); lysable non-LVO: max(0, 1 - onset_to_needle/270) "
                         "(0 if no lysis); combined = unweighted mean over both groups",
    }
    sens = _sensitivity(rows, truth) if with_sensitivity else []
    res = EvalResult(meta=meta, summary=summary, sensitivity=sens, show_cases=show, cases=cases)
    if "realistic" in summary and "case" in summary["realistic"]:
        res.headline = _headline(summary)
    return res


# ============================================================================================ markdown
def _f(x: Any, nd: int = 1) -> str:
    if x is None:
        return "–"
    if isinstance(x, float):
        return f"{x:.{nd}f}"
    return str(x)


def _signed(x: float | None) -> str:
    return "–" if x is None else f"{x:+.1f}"


def _lvo_table(summary: Mapping[str, Any]) -> list[str]:
    out = ["| Profile | Helicopter | Policy | n | Median onset→groin | Mean | Groin ≤ 6 h | ≤ 24 h | "
           "Saving vs nearest: mean / median | Faster / slower (≥ 30 min faster) | Lysed ≤ 4.5 h (lysable) | "
           "Median onset→needle |",
           "|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for p in PROFILES:
        for h in HELI_SETTINGS:
            for pol in (*POLICIES, ORACLE):
                m = summary[p][h][pol]["lvo"]
                sv = m["groin_saving_vs_nearest"]
                out.append(f"| {p} | {h} | {POLICY_LABEL[pol]} | {m['n']} | {_f(m['onset_to_groin']['median'])} | "
                           f"{_f(m['onset_to_groin']['mean'])} | {m['groin_within_6h']} ({_f(m['pct_groin_within_6h'])} %) | "
                           f"{m['groin_within_24h']} ({_f(m['pct_groin_within_24h'])} %) | "
                           f"{_f(sv['mean'])} / {_f(sv['median'])} | {sv['faster']} / {sv['slower']} "
                           f"({sv['faster_by_30_plus']}) | {m['lysed_within_4_5h']}/{m['lysable_n']} | "
                           f"{_f(m['onset_to_needle']['median'])} |")
    return out


def _nl_table(summary: Mapping[str, Any]) -> list[str]:
    out = ["| Profile | Helicopter | Policy | n | Lysed ≤ 4.5 h | Median onset→needle | Mean | "
           "Needle delay vs nearest: mean / median / max | Delayed patients | Lysis lost vs nearest |",
           "|---|---|---|---|---|---|---|---|---|---|"]
    for p in PROFILES:
        for h in HELI_SETTINGS:
            for pol in POLICIES:
                m = summary[p][h][pol]["non_lvo_lysable"]
                d = m["needle_delay_vs_nearest"]
                out.append(f"| {p} | {h} | {POLICY_LABEL[pol]} | {m['n']} | {m['lysed_within_4_5h']} "
                           f"({_f(m['pct_lysed_within_4_5h'])} %) | {_f(m['onset_to_needle']['median'])} | "
                           f"{_f(m['onset_to_needle']['mean'])} | {_f(d['mean'])} / {_f(d['median'])} / {_f(d['max'])} | "
                           f"{d['delayed']} | {m['lysis_lost_vs_nearest']} |")
    return out


def _cost_table(summary: Mapping[str, Any]) -> list[str]:
    out = ["| Profile | Helicopter | Policy | Mimic (n) bypassed | TIA bypassed | Hemorrhage bypassed | "
           "Ischemic non-LVO bypassed | Mean extra min to first door (mimic+TIA) | Mean extra min if bypassed (mimic / TIA / bleed) | "
           "Bleeds at a hub first | All cases: bypassed / first door at a hub |",
           "|---|---|---|---|---|---|---|---|---|---|---|"]
    for p in PROFILES:
        for h in HELI_SETTINGS:
            for pol in POLICIES:
                c, a = summary[p][h][pol]["cost"], summary[p][h][pol]["all_cases"]
                out.append(f"| {p} | {h} | {POLICY_LABEL[pol]} | {c['mimic']['bypassed']}/{c['mimic']['n']} | "
                           f"{c['tia']['bypassed']}/{c['tia']['n']} | {c['hemorrhage']['bypassed']}/{c['hemorrhage']['n']} | "
                           f"{c['ischemic_non_lvo']['bypassed']}/{c['ischemic_non_lvo']['n']} | "
                           f"{_f(c['mimic_or_tia']['extra_to_first_door']['mean'])} | "
                           f"{_f(c['mimic']['extra_if_bypassed']['mean'])} / {_f(c['tia']['extra_if_bypassed']['mean'])} / "
                           f"{_f(c['hemorrhage']['extra_if_bypassed']['mean'])} | "
                           f"{c['hemorrhage']['first_door_is_hub']}/{c['hemorrhage']['n']} | "
                           f"{a['bypassed']} / {a['first_door_is_hub']} of {a['n']} |")
    return out


def _proxy_table(summary: Mapping[str, Any]) -> list[str]:
    out = ["| Profile | Helicopter | " + " | ".join(POLICY_LABEL[p] for p in (*POLICIES, ORACLE)) + " |",
           "|---|---|" + "---|" * (len(POLICIES) + 1)]
    for p in PROFILES:
        for h in HELI_SETTINGS:
            cells = []
            for pol in (*POLICIES, ORACLE):
                x = summary[p][h][pol]["outcome_proxy"]
                cells.append(f"{_f(x['combined'], 3)} (LVO {_f(x['lvo'], 3)}, non-LVO {_f(x['non_lvo_lysable'], 3)})")
            out.append(f"| {p} | {h} | " + " | ".join(cells) + " |")
    return out


def _sens_table(sens: Sequence[Mapping[str, Any]]) -> list[str]:
    out = ["| Parameter | Value | Policy | LVO median onset→groin | LVO mean saving vs nearest | LVO groin ≤ 6 h | "
           "Non-LVO mean needle delay | Non-LVO lysis lost | Mimic+TIA bypassed | Outcome proxy |",
           "|---|---|---|---|---|---|---|---|---|---|"]
    for row in sens:
        pols = SENSITIVITY_POLICIES[row["parameter"]]
        for pol in pols:
            m = row["policies"][pol]
            val = f"**{row['value']:g}** (default)" if row["is_default"] else f"{row['value']:g}"
            out.append(f"| `{row['parameter']}` | {val} | {POLICY_LABEL[pol]} | {_f(m['lvo_median_onset_to_groin'])} | "
                       f"{_f(m['lvo_mean_saving_vs_nearest'])} | {_f(m['lvo_pct_within_6h'])} % | "
                       f"{_f(m['non_lvo_mean_needle_delay'])} | {m['non_lvo_lysis_lost']} | {m['mimic_tia_bypassed']} | "
                       f"{_f(m['proxy_combined'], 3)} |")
    return out


def _dest(o: Mapping[str, Any]) -> str:
    air = "✈" if o["transport_mode"] == "air" else ""
    if o["strategy"] == "mothership" and o["bypass"]:
        return f"MS {o['first_hospital_id']}{air}"
    if o["thrombectomy_hospital_id"] != o["first_hospital_id"]:
        return f"DS {o['first_hospital_id']}{air}→{o['thrombectomy_hospital_id']}"
    return f"DS {o['first_hospital_id']}{air}"


def _show_metric(rec: Mapping[str, Any], o: Mapping[str, Any]) -> str:
    dx = rec["diagnosis"]
    if dx == "ischemic_lvo":
        return f"groin {_f(o['onset_to_groin_min'])}"
    if dx == "ischemic_non_lvo" and rec["lysis_contraindicated"] is False:
        return f"needle {_f(o['onset_to_needle_min'])}"
    return f"door {_signed(o['extra_to_first_door_min'])}"


def _show_story(rec: Mapping[str, Any], key: str) -> str:
    s = rec["settings"][key]
    near, rule, exp = s["always_nearest"], s["race_rule"], s["expected"]
    dx = rec["diagnosis"]
    parts = []
    if dx == "ischemic_lvo":
        for name, o in (("rule", rule), ("expected", exp)):
            d = near["onset_to_groin_min"] - o["onset_to_groin_min"]
            parts.append(f"{name}: {_dest(o)}, groin {d:.1f} min earlier and needle "
                         f"{o['extra_to_first_door_min']:.1f} min later than nearest-unit routing"
                         if o["bypass"] else f"{name}: {_dest(o)} (= nearest-unit routing)")
    elif dx == "ischemic_non_lvo":
        parts.append(f"rule: {_dest(rule)}, needle {_signed(rule['extra_to_first_door_min'])} min vs nearest")
    else:
        for name, o in (("rule", rule), ("expected", exp)):
            parts.append(f"{name}: {_dest(o)}" + (f", bypasses {near['first_hospital_id']} for "
                                                  f"{o['extra_to_first_door_min']:.1f} extra min" if o["bypass"] else
                                                  ", no bypass"))
    return "; ".join(parts)


def _show_table(show: Sequence[Mapping[str, Any]]) -> list[str]:
    out = ["| Case | Title | CT (ground truth) | RACE (p_lvo) | Setting | Nearest | Hub | RACE rule | Expected | "
           "Outcome nearest / hub / rule / expected |",
           "|---|---|---|---|---|---|---|---|---|---|"]
    for rec in show:
        dx = rec["diagnosis"] + (f" ({rec['mimic_type']})" if rec["mimic_type"] else "") + \
            (f" ({rec['occlusion_site']})" if rec["occlusion_site"] else "") + \
            (", lysis contraindicated" if rec["lysis_contraindicated"] else "")
        keys = ["realistic/case"] + (["realistic/ground"] if rec["helicopter_available"] else [])
        for key in keys:
            s = rec["settings"][key]
            outcome = " / ".join(_show_metric(rec, s[p]) for p in POLICIES)
            out.append(f"| {rec['case_id']} | {rec['title']} | {dx} | {rec['race']} ({_f(rec['p_lvo'], 2)}) | "
                       f"{key} | {_dest(s['always_nearest'])} | {_dest(s['always_hub'])} | {_dest(s['race_rule'])} | "
                       f"{_dest(s['expected'])} | {outcome} |")
    return out


def render_markdown(res: EvalResult) -> str:
    m, h, s = res.meta, res.headline, res.summary
    conf = m["race_ge_5_as_lvo_test"]
    L: list[str] = []
    add = L.append
    add("# Routing evaluation against the CT ground truth")
    add("")
    add("Generated by `cd backend && .venv/Scripts/python eval/routing_eval.py` (deterministic, offline). "
        "Machine-readable results: [`backend/eval/results/routing_eval.json`](../backend/eval/results/routing_eval.json). "
        "Do not edit the numbers by hand: re-run the script.")
    add("")
    add("## Headline numbers (for the pitch)")
    add("")
    add(f"Setting: **{h['setting']}**, all {m['cases']} handout cases, scene decision point, routing provider "
        f"`{m['routing_provider']}`. Baseline = always the nearest stroke unit (drip-and-ship, today's rule of thumb).")
    add("")
    add(f"1. **LVO patients ({h['lvo_n']}):** our RACE rule cuts the median onset-to-groin time from "
        f"**{_f(h['lvo_median_groin_nearest'])} to {_f(h['lvo_median_groin_rule'])} min "
        f"({_f(h['lvo_median_groin_cut_rule'])} min less)**; mean saving per LVO patient "
        f"**{_f(h['lvo_mean_saving_rule'])} min**; {h['lvo_faster_rule']} of {h['lvo_n']} reach thrombectomy sooner, "
        f"by {_f(h['lvo_mean_saving_if_faster_rule'])} min on average ({h['lvo_slower_rule']} later). "
        f"Groin puncture within 6 h: {h['lvo_within_6h_nearest']} → {h['lvo_within_6h_rule']} patients.")
    add(f"2. **Non-LVO ischemic strokes that can be lysed ({h['non_lvo_n']}):** they lose on average "
        f"**{_f(h['non_lvo_mean_delay_rule'])} min** to thrombolysis (max {_f(h['non_lvo_max_delay_rule'])} min, "
        f"{h['non_lvo_delayed_rule']} patients delayed at all) and **{h['non_lvo_lysis_lost_rule']}** lose the 4.5 h window. "
        f"Sending everyone to a hub would cost them {_f(h['non_lvo_mean_delay_hub'])} min on average.")
    add(f"3. **Cost side (mimics + TIA, {h['mimic_tia_n']} patients):** the rule drives past the nearest unit for "
        f"**{h['mimic_tia_bypassed_rule']}** of them (always-hub: {h['mimic_tia_bypassed_hub']}, expected mode: "
        f"{h['mimic_tia_bypassed_expected']}). See SHOW-07. Patients whose first door is a hub: nearest-unit routing "
        f"{h['hub_first_nearest']}, rule {h['hub_first_rule']}, expected {h['hub_first_expected']}, always-hub "
        f"{h['hub_first_hub']} of {m['cases']} (hub capacity is not modelled).")
    bd = h["rule_bypassed_by_diagnosis"]
    add(f"   Of the **{h['rule_bypassed_total']}** patients the rule drives past their nearest unit, "
        f"{bd['ischemic_lvo']} are LVO (they gain), {bd['hemorrhage']} are bleeds (they reach a hub, where neurosurgery is likely: an assumption), "
        f"{bd['ischemic_non_lvo']} are non-LVO ischemic and {bd['mimic'] + bd['tia']} mimic/TIA (they pay).")
    add(f"4. **Expected-time mode** is more aggressive: median onset-to-groin {_f(h['lvo_median_groin_expected'])} min "
        f"(mean LVO saving {_f(h['lvo_mean_saving_expected'])} min) for {_f(h['non_lvo_mean_delay_expected'])} min mean "
        f"thrombolysis delay. Outcome proxy (higher = better, 0–1): nearest {_f(h['proxy_nearest'], 3)}, hub "
        f"{_f(h['proxy_hub'], 3)}, rule {_f(h['proxy_rule'], 3)}, expected {_f(h['proxy_expected'], 3)}, hindsight oracle "
        f"{_f(h['proxy_oracle'], 3)}.")
    add("")
    add("## Method")
    add("")
    add(f"- **Cases:** {m['cases']} handout cases (`scenarios.csv`, {m['showcase_cases']} SHOW + 200 SYN). CT ground truth "
        f"(`ground-truth.json`): " + ", ".join(f"{k} {v}" for k, v in m["diagnoses"].items())
        + f"; thrombolysis contraindicated in {m['lysis_contraindicated']} ischemic cases.")
    add("- **Two phases.** *Routing* calls the engine per case (`decide_for_scenario`, phase `scene`) with only what the crew "
        "knows on scene; it never opens `ground-truth.json` (tested in `backend/tests/test_routing_eval.py`). *Scoring* "
        "joins the routed outcomes with the ground truth.")
    add("- **Policies** are read off the engine's `Decision` (both strategies are always computed), no times are re-implemented:")
    add("  - `always_nearest` = strategy A: nearest stroke unit, lysis there, transfer to a hub if LVO (DIDO + transfer "
        "+ DTG transfer). Today's rule of thumb and the baseline.")
    add("  - `always_hub` = strategy B: mothership for every suspected stroke.")
    add("  - `race_rule` = our default (`mode=rule`): RACE ≥ 5 → direct if it saves groin time and delays the needle by ≤ 30 min.")
    add("  - `expected` = `mode=expected`: minimise p_lvo·groin + (1 − p_lvo)·needle.")
    add("  - `oracle` (hindsight reference, uses the CT): LVO → whichever strategy reaches groin first; everyone else → nearest unit.")
    add("- **Settings:** profiles `realistic` (DIDO 120, DTG 90/45, on scene 20) and `target` (DIDO 60, DTG 60/30, on scene "
        "15); helicopter `case` = the case's `helicopter_available` (daylight, no fog/snow, free; "
        f"{m['helicopter_available_cases']} of {m['cases']} cases), `ground` = never fly.")
    add("- **Metrics** (all minutes since onset, or since last-known-well for wake-up/unwitnessed strokes):")
    add("  - LVO (`thrombectomy_candidate`): onset→groin under the chosen strategy; share within 6 h / 24 h; paired saving "
        "vs `always_nearest`; onset→needle for LVO patients without contraindication if lysis is still inside 4.5 h.")
    add("  - Ischemic non-LVO without contraindication: onset→needle, share lysed within 4.5 h, needle delay vs nearest "
        "(= extra minutes to the first door: door-to-needle is 30 min at every unit), patients whose lysis window closes "
        "only because of the policy (\"lysis lost\").")
    add("  - Hemorrhage / mimic / TIA (and non-LVO ischemic): **unnecessary bypasses** = first hospital is not the nearest "
        "stroke unit; extra minutes to the first door. Hemorrhage is reported separately: the handout notes it "
        "*benefits from a center with neurosurgery*, so a hub may help it (we count bleeds whose first door is a hub; "
        "assumption: hub ≈ neurosurgery on site, not in the handout data).")
    add(f"  - **Outcome proxy** (primer S3, smooth decay): {m['outcome_proxy']}. Linear decay to zero at the window end is "
        "the simplest shape consistent with the pooled trials (thrombolysis benefit gone near 4.5 h; thrombectomy benefit "
        "falls steadily with time to reperfusion). Equal weights per patient understate thrombectomy (larger absolute "
        "effect), i.e. the proxy is conservative for the hub policies. It is an index, not a clinical outcome.")
    add(f"- **RACE ≥ 5 as an LVO test on these {m['cases']} cases:** TP {conf['tp']}, FP {conf['fp']}, FN {conf['fn']}, "
        f"TN {conf['tn']} → sensitivity {_f(conf['sensitivity'], 2)}, specificity {_f(conf['specificity'], 2)}, PPV "
        f"{_f(conf['ppv'], 2)}. Every false positive is a potential unnecessary bypass; every false negative stays on "
        "drip-and-ship.")
    add("")
    add("## Assumptions (state them in the pitch)")
    add("")
    add(f"- Synthetic data (handout seed 20261204); no real patients. Routing provider `{m['routing_provider']}` "
        "(precomputed OSRM car matrix, 3 km grid) × **0.85** for blue-light driving; matrix absolute times are ~2–4 % "
        "pessimistic vs live OSRM (see scenario-numbers.md). Hospital set: the 14 handout centers (cross-border extension "
        f"{'ON' if m['include_extension_hospitals'] else 'OFF'}).")
    add("- Process times from `time-targets.json` via `backend/data/time_profiles.yaml` (`constants_version` "
        + ", ".join(f"`{v}`" for v in m["constants_version"].values()) + ").")
    add("- **Team choices** (not in the handout): 30 min cap on the extra thrombolysis delay in rule mode; helicopter only "
        "if ≥ 10 min faster than the road; helicopter liftoff time also covers reaching the scene; p_lvo curve from the "
        "handout's sens 0.84 / spec 0.73 / 25 % prevalence, logistic in the score (not fitted on the ground truth); "
        "never trade away a still-possible thrombolysis on a score alone; transfer hub = the one fastest from the first unit.")
    add("- Anticoagulation is unknown on scene (not in `scenarios.csv`), so routing assumes lysis is possible; the "
        "contraindication from the CT ground truth is only used for scoring.")
    add("- No capacity, no time of day effects on in-hospital times, thrombectomy 24/7 at all six hubs (handout).")
    add("")
    add("## 1. LVO patients (thrombectomy candidates)")
    add("")
    L.extend(_lvo_table(s))
    add("")
    add("## 2. Ischemic non-LVO, thrombolysis not contraindicated")
    add("")
    L.extend(_nl_table(s))
    add("")
    add("## 3. Cost side: bypasses of the nearest stroke unit")
    add("")
    add("\"Bypassed\" = first hospital is not the nearest stroke unit. For hemorrhage a hub is not necessarily a cost "
        "(neurosurgery), so the last column shows how many bleeds reach a hub first.")
    add("")
    L.extend(_cost_table(s))
    add("")
    add("## 4. Outcome proxy (0–1, higher is better)")
    add("")
    add("Combined (LVO, lysable non-LVO) per policy. Mimics, TIA and hemorrhage are not in the proxy (no time-critical "
        "reperfusion therapy); their cost is in section 3.")
    add("")
    L.extend(_proxy_table(s))
    add("")
    add("## 5. Sensitivity (realistic profile, per-case helicopter)")
    add("")
    add("One parameter changed at a time, everything else at the profile default. DIDO changes every policy that uses "
        "drip-and-ship; the 30 min cap and the helicopter threshold are team choices.")
    add("")
    L.extend(_sens_table(res.sensitivity))
    add("")
    add("## 6. SHOW cases with their ground truth")
    add("")
    add("Realistic profile. MS = mothership (direct to a hub), DS = nearest stroke unit (→ transfer hub), ✈ = first leg by "
        "helicopter. Outcome: LVO → onset→groin, lysable non-LVO → onset→needle, others → extra minutes to the first door "
        "vs the nearest unit.")
    add("")
    L.extend(_show_table(res.show_cases))
    add("")
    for rec in res.show_cases:
        line = f"- **{rec['case_id']} {rec['title']}** (CT: {rec['diagnosis'].replace('_', ' ')}"
        line += f", {rec['mimic_type'].replace('_', ' ')}" if rec["mimic_type"] else ""
        line += f"). {_show_story(rec, 'realistic/case')}."
        if rec["helicopter_available"]:
            line += f" Ground only: {_show_story(rec, 'realistic/ground')}."
        if rec["note"]:
            line += f" Handout note: *{rec['note']}*"
        add(line)
    add("")
    add("## Caveats")
    add("")
    add("- 208 synthetic cases drawn from the handout's distributions; the absolute minutes depend on the generator "
        "(onset-to-call log-normal median 60 min, response 8 min + 1 min/km) and on the profile. The *differences* between "
        "policies are more robust than the absolute values (both strategies share the matrix bias).")
    add("- The decision is taken once, when leaving the scene. No re-routing en route, no secondary helicopter "
        "availability check, no hospital capacity.")
    add("- The outcome proxy is a linear index, not mRS; it ignores lysis-only recanalisation in LVO patients and "
        "late-window (6–24 h) thrombectomy benefit.")
    add("- The oracle is not achievable: it knows the CT result on scene.")
    add("")
    return "\n".join(L)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--json-out", type=Path, default=RESULTS_JSON)
    ap.add_argument("--md-out", type=Path, default=REPORT_MD)
    ap.add_argument("--no-write", action="store_true", help="print the headline only")
    ap.add_argument("--no-sensitivity", action="store_true")
    args = ap.parse_args(argv)
    # Deterministic, offline: the precomputed matrix and the 14 handout hospitals, whatever backend/.env says.
    settings.routing_provider = "matrix"
    settings.include_extension_hospitals = False
    res = evaluate(with_sensitivity=not args.no_sensitivity)
    if not args.no_write:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(res.to_json() + "\n", encoding="utf-8")
        args.md_out.write_text(render_markdown(res), encoding="utf-8")
        print(f"wrote {args.json_out} and {args.md_out}")
    print(json.dumps(res.headline, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
