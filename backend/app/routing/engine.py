"""Deterministic routing decision engine (pure functions, no I/O).

Two strategies are always computed from the decision point t0:

A. drip-and-ship  - go to the NEAREST stroke unit (SU), thrombolysis there; if the patient needs
                    thrombectomy (EVT) they are transferred to the thrombectomy center (TC) that is
                    fastest to reach from that SU.
                    needle = t_SU + DTN
                    groin  = t_SU + DIDO + transfer_overhead + t_transfer(SU->TC) + DTG_transfer
                    (if the nearest SU is itself a TC: groin = t_SU + DTG_direct, A == B)
B. mothership     - go directly to the NEAREST TC.
                    needle = t_TC + DTN
                    groin  = t_TC + DTG_direct

Transport legs (primer P4):
  ground = OSRM drive time x ambulance_speed_factor (0.85: blue-light driving ~15 % faster)
  air    = helicopter_dispatch_and_liftoff + straight-line km / helicopter_cruise_kmh + landing_to_door
           (10 + km/220*60 + 5 min; assumption: the liftoff time also covers reaching the scene / the SU).
  With helicopter_available=True each leg (scene->nearest SU, scene->nearest TC, SU->TC transfer) flies only if
  the best air option beats the best ROAD option for that leg by >= helicopter_min_gain_min (10, team choice:
  nobody calls a helicopter to save 2 min); the chosen mode is reported (StrategyResult.transport_mode /
  transfer_mode), and "nearest" then means fastest to reach with that mode.
  The air transfer is counted on top of the full DIDO (conservative: liftoff may overlap with DIDO).

phase="dispatch" adds response (DecideRequest.response_min, else the profile default) + on_scene to every
needle/groin time. Baseline ("always nearest stroke unit") == strategy A.

Treatment windows count from last-known-well (`lkw` = minutes since LKW at t0; equals onset when it is
known, wake-up / unwitnessed strokes use the LKW): lysis <= 4.5 h; EVT <= 6 h standard, <= 24 h for
selected patients ("late window": needs advanced imaging, flagged).

Decision modes (both selectable, default "rule"):
  rule      RACE unknown            -> A  (re-evaluate on scene)
            RACE <  threshold       -> A  (fastest thrombolysis)
            RACE >= threshold       -> B  if groin saved > 0 and extra needle delay <= max_needle_delay_min
                                    -> B  if groin saved > 0 and thrombolysis is not possible anyway
                                    -> A  otherwise
  expected  p = p_lvo(RACE) (app/routing/lvo.py). For each strategy
                E = p * groin + (1 - p) * needle
            = expected minutes to the treatment that matters (thrombectomy if LVO, else thrombolysis /
            stroke-unit treatment; when lysis is impossible `needle` is still door + DTN = time to CT-based
            stroke-unit care, so the term stays comparable). Pick B iff E_B < E_A. Break-even:
            p* = needle_delay / (groin_saved + needle_delay).
  Guards shared by both modes (checked first): same hospital -> A; RACE unknown -> A; direct groin beyond the
  24 h window -> A; B not faster to groin -> A; going direct would close a lysis window that A keeps open
  -> A (deliberate deviation: never trade away a still-possible thrombolysis on a score alone).
"""
from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Literal

from app.routing.config import TimeConstants
from app.routing.haversine import haversine_km
from app.routing.lvo import p_lvo as race_to_p_lvo
from app.routing.models import Decision, Hospital, RegionCell, StrategyResult

TransferFn = Callable[[str, str], float]   # seconds between two hospitals (ground)
Phase = Literal["dispatch", "scene"]
Mode = Literal["ground", "air"]
DecisionMode = Literal["rule", "expected"]
StrategyKey = Literal["drip_and_ship", "mothership"]

FLAG_LYSIS_WINDOW_CLOSED = "lysis_window_closed"
FLAG_LATE_WINDOW = "late_window_requires_advanced_imaging"
FLAG_EVT_WINDOW_CLOSED = "thrombectomy_window_closed"
FLAG_ONSET_UNKNOWN = "onset_unknown_using_last_known_well"
FLAG_ANTICOAGULATED = "anticoagulated_no_lysis"


class NoHospitalReachable(ValueError):
    """No stroke unit / thrombectomy center in the durations map."""


@dataclass(frozen=True)
class Plan:
    """Raw (unrounded) times in minutes from t0 for one strategy."""
    key: StrategyKey
    first: Hospital
    tc: Hospital
    drive_min: float                   # first leg, chosen mode
    transfer_drive_min: float | None   # SU -> TC, chosen mode
    needle_min: float                  # time to needle if lysis were allowed
    groin_min: float
    transport_mode: Mode = "ground"
    transfer_mode: Mode | None = None
    ground_drive_min: float | None = None


@dataclass(frozen=True)
class Evaluation:
    a: Plan
    b: Plan
    offset_min: float
    response_min: float = 0.0
    helicopter: bool = False

    @property
    def same_hospital(self) -> bool:
        return self.a.first.id == self.b.first.id

    @property
    def groin_saved_by_b(self) -> float:
        return self.a.groin_min - self.b.groin_min

    @property
    def needle_delay_of_b(self) -> float:
        return self.b.needle_min - self.a.needle_min


def _r(x: float) -> float:
    return round(x, 1)


def _hmap(hospitals: Iterable[Hospital] | Mapping[str, Hospital]) -> dict[str, Hospital]:
    if isinstance(hospitals, Mapping):
        return dict(hospitals)
    return {h.id: h for h in hospitals}


def air_minutes(km: float, c: TimeConstants) -> float:
    """Helicopter leg: dispatch/liftoff + straight-line flight + landing-to-door (minutes)."""
    return c.helicopter_dispatch_and_liftoff_min + km / c.helicopter_cruise_kmh * 60.0 + c.helicopter_landing_to_door_min


def _pick(cands: Iterable[str], ground: Mapping[str, float], air: Mapping[str, float],
          min_gain: float) -> tuple[str, float, Mode] | None:
    """Fastest destination among `cands`: the best road option, unless the best air option beats it by at
    least `min_gain` minutes (nobody calls a helicopter to save 2 minutes). Returns (id, minutes, mode)."""
    cands = list(cands)
    g = min((h for h in cands if h in ground), key=lambda h: ground[h], default=None)
    a = min((h for h in cands if h in air), key=lambda h: air[h], default=None)
    if a is not None and (g is None or air[a] + min_gain <= ground[g]):
        return a, air[a], "air"
    if g is None:
        return None
    return g, ground[g], "ground"


def evaluate(
    durations_s: Mapping[str, float],
    transfer_s: TransferFn,
    hospitals: Iterable[Hospital] | Mapping[str, Hospital],
    c: TimeConstants,
    phase: Phase = "scene",
    *,
    response_min: float | None = None,
    origin: tuple[float, float] | None = None,
    helicopter_available: bool = False,
) -> Evaluation:
    """Compute strategies A and B (no recommendation yet)."""
    hs = _hmap(hospitals)
    f = c.ambulance_speed_factor
    ground = {hid: durations_s[hid] / 60.0 * f for hid in hs if durations_s.get(hid) is not None}
    air: dict[str, float] = {}
    if helicopter_available and origin is not None:
        air = {hid: air_minutes(haversine_km(origin[0], origin[1], h.lat, h.lng), c) for hid, h in hs.items()}
    gain = c.helicopter_min_gain_min
    su_pick = _pick((h for h in hs if hs[h].stroke_unit), ground, air, gain)
    tc_pick = _pick((h for h in hs if hs[h].thrombectomy), ground, air, gain)
    if su_pick is None or tc_pick is None:
        raise NoHospitalReachable("need at least one reachable stroke unit and one thrombectomy center")
    su_id, t_su, m_su = su_pick
    tc_id, t_tc, m_tc = tc_pick
    resp = c.response_to_scene_min if response_min is None else float(response_min)
    offset = resp + c.on_scene_min if phase == "dispatch" else 0.0

    su = hs[su_id]
    if su.thrombectomy:
        a = Plan("drip_and_ship", su, su, t_su, None, offset + t_su + c.door_to_needle_min,
                 offset + t_su + c.door_to_groin_direct_min, m_su, None, ground.get(su_id))
    else:
        all_tcs = [hid for hid, h in hs.items() if h.thrombectomy]
        tr_ground = {t: transfer_s(su_id, t) / 60.0 * f for t in all_tcs}
        tr_air = ({t: air_minutes(haversine_km(su.lat, su.lng, hs[t].lat, hs[t].lng), c) for t in all_tcs}
                  if helicopter_available else {})
        tc_from_su, t_tr, m_tr = _pick(all_tcs, tr_ground, tr_air, gain)
        groin = offset + t_su + c.door_in_door_out_min + c.transfer_overhead_min + t_tr + c.door_to_groin_transfer_min
        a = Plan("drip_and_ship", su, hs[tc_from_su], t_su, t_tr, offset + t_su + c.door_to_needle_min, groin,
                 m_su, m_tr, ground.get(su_id))

    tc = hs[tc_id]
    b = Plan("mothership", tc, tc, t_tc, None, offset + t_tc + c.door_to_needle_min,
             offset + t_tc + c.door_to_groin_direct_min, m_tc, None, ground.get(tc_id))
    return Evaluation(a, b, offset, resp if phase == "dispatch" else 0.0, helicopter_available)


def _lysis_ok(needle_min: float, lkw: float | None, anticoagulants: bool | None, c: TimeConstants) -> bool:
    if anticoagulants is True:
        return False
    return lkw is None or lkw + needle_min <= c.lysis_window_min


def _evt_ok(groin_min: float, lkw: float | None, c: TimeConstants) -> bool:
    return lkw is None or lkw + groin_min <= c.thrombectomy_window_min


def _evt_window(groin_min: float, lkw: float | None, c: TimeConstants) -> Literal["standard", "late", "closed"] | None:
    if lkw is None:
        return None
    t = lkw + groin_min
    if t <= c.thrombectomy_simple_window_min:
        return "standard"
    return "late" if t <= c.thrombectomy_window_min else "closed"


def expected_minutes(p: Plan, p_lvo: float) -> float:
    """Expected minutes to the effective treatment: p * groin + (1 - p) * needle (see module docstring)."""
    return p_lvo * p.groin_min + (1.0 - p_lvo) * p.needle_min


def _how(mode: Mode | None, helicopter: bool) -> str:
    if not helicopter:
        return ""
    return " by helicopter" if mode == "air" else " by road"


def _label(p: Plan, same: bool) -> str:
    air = " (helicopter)" if p.transport_mode == "air" else ""
    if p.key == "mothership":
        return f"Mothership: direct to {p.first.city} ({p.first.id}){air}"
    if same:
        return f"Nearest stroke unit with thrombectomy: {p.first.city} ({p.first.id}){air}"
    tr = " by helicopter" if p.transfer_mode == "air" else ""
    return f"Drip-and-ship via {p.first.city} ({p.first.id}){air} -> {p.tc.city} ({p.tc.id}){tr}"


def _result(p: Plan, same: bool, lkw: float | None, anticoag: bool | None, c: TimeConstants,
            p_lvo: float | None) -> StrategyResult:
    needle = _r(p.needle_min) if _lysis_ok(p.needle_min, lkw, anticoag, c) else None
    return StrategyResult(
        key=p.key,
        label=_label(p, same),
        first_hospital_id=p.first.id,
        thrombectomy_hospital_id=p.tc.id,
        drive_to_first_min=_r(p.drive_min),
        transfer_drive_min=None if p.transfer_drive_min is None else _r(p.transfer_drive_min),
        needle_min=needle,
        groin_min=_r(p.groin_min),
        onset_to_needle_min=None if (lkw is None or needle is None) else _r(lkw + p.needle_min),
        onset_to_groin_min=None if lkw is None else _r(lkw + p.groin_min),
        transport_mode=p.transport_mode,
        transfer_mode=p.transfer_mode,
        ground_drive_to_first_min=None if p.ground_drive_min is None else _r(p.ground_drive_min),
        expected_treatment_min=None if p_lvo is None else _r(expected_minutes(p, p_lvo)),
        thrombectomy_window=_evt_window(p.groin_min, lkw, c),
    )


def choose(
    ev: Evaluation,
    c: TimeConstants,
    race: int | None,
    lkw: float | None,
    anticoagulants: bool | None,
    mode: DecisionMode = "rule",
    p_lvo: float | None = None,
) -> tuple[StrategyKey, str]:
    """Apply the decision mode. Returns (strategy key, one-sentence reason)."""
    a, b = ev.a, ev.b
    thr = c.race_lvo_threshold
    saved = ev.groin_saved_by_b
    delay = ev.needle_delay_of_b
    lysis_a = _lysis_ok(a.needle_min, lkw, anticoagulants, c)
    lysis_b = _lysis_ok(b.needle_min, lkw, anticoagulants, c)

    if ev.same_hospital:
        return "drip_and_ship", (f"The nearest stroke unit, {a.first.name}, also performs thrombectomy, "
                                 "so both strategies lead to the same hospital: go there.")
    if race is None:
        return "drip_and_ship", ("RACE pending: go towards the nearest stroke unit for the fastest thrombolysis, "
                                 "and re-evaluate on scene once the RACE score is known.")
    if mode == "rule" and race < thr:
        return "drip_and_ship", (f"RACE {race} is below {thr}, so a large-vessel occlusion is unlikely: "
                                 f"the nearest stroke unit, {a.first.name}, gives the fastest thrombolysis.")
    if not _evt_ok(b.groin_min, lkw, c):
        return "drip_and_ship", (f"Even going direct, groin puncture would be more than "
                                 f"{c.thrombectomy_window_min / 60:.0f} h after last-known-well, so thrombectomy "
                                 "offers no benefit: go to the nearest stroke unit.")
    if saved <= 0:
        return "drip_and_ship", ("Going direct would not reach thrombectomy any sooner than drip-and-ship, "
                                 f"so the nearest stroke unit, {a.first.name}, is the better choice.")
    if lysis_a and not lysis_b:
        return "drip_and_ship", (f"Going direct would save {saved:.0f} min to thrombectomy but would push thrombolysis "
                                 f"beyond the 4.5 h window, so stop at {a.first.name} for lysis first.")
    if mode == "expected":
        p = p_lvo if p_lvo is not None else race_to_p_lvo(race, c.lvo_sensitivity, c.lvo_specificity,
                                                           c.lvo_prevalence)
        ea, eb = expected_minutes(a, p), expected_minutes(b, p)
        p_star = delay / (saved + delay) if saved + delay > 0 else 0.0
        if eb < ea:
            return "mothership", (f"With p(LVO) {p:.0%}, going direct to {b.first.name} gives the shorter expected time "
                                  f"to effective treatment ({eb:.0f} vs {ea:.0f} min; direct pays off above "
                                  f"p(LVO) {p_star:.0%}).")
        return "drip_and_ship", (f"With p(LVO) {p:.0%}, the nearest stroke unit {a.first.name} gives the shorter "
                                 f"expected time to effective treatment ({ea:.0f} vs {eb:.0f} min; direct would pay "
                                 f"off only above p(LVO) {p_star:.0%}).")
    if not lysis_a and not lysis_b:
        why = "the patient is anticoagulated" if anticoagulants is True else "the 4.5 h lysis window will be over"
        return "mothership", (f"Thrombolysis is not possible because {why}, so only thrombectomy counts: "
                              f"going direct to {b.first.name} saves {saved:.0f} min to groin puncture.")
    if delay <= c.max_needle_delay_min:
        return "mothership", (f"Going direct to {b.first.name} saves {saved:.0f} min to thrombectomy and delays "
                              f"thrombolysis by only {delay:.0f} min (accepted limit {c.max_needle_delay_min:.0f} min).")
    return "drip_and_ship", (f"Going direct would save {saved:.0f} min to thrombectomy but delay thrombolysis by "
                             f"{delay:.0f} min, more than the accepted {c.max_needle_delay_min:.0f} min: "
                             f"stop at {a.first.name} first.")


def window_flags(ev: Evaluation, c: TimeConstants, lkw: float | None, anticoagulants: bool | None,
                 onset_known: bool | None, rec: Plan) -> list[str]:
    flags: list[str] = []
    if onset_known is False:
        flags.append(FLAG_ONSET_UNKNOWN)
    if anticoagulants is True:
        flags.append(FLAG_ANTICOAGULATED)
    if lkw is not None:
        if lkw + ev.a.needle_min > c.lysis_window_min:
            flags.append(FLAG_LYSIS_WINDOW_CLOSED)
        w = _evt_window(rec.groin_min, lkw, c)
        if w == "late":
            flags.append(FLAG_LATE_WINDOW)
        elif w == "closed":
            flags.append(FLAG_EVT_WINDOW_CLOSED)
    return flags


def decide(
    durations_s: Mapping[str, float],
    transfer_s: TransferFn,
    hospitals: Iterable[Hospital] | Mapping[str, Hospital],
    c: TimeConstants,
    *,
    race: int | None = None,
    lkw_minutes_ago: float | None = None,
    anticoagulants: bool | None = None,
    phase: Phase = "scene",
    constants_version: str = "",
    routing_provider: str = "",
    response_min: float | None = None,
    origin: tuple[float, float] | None = None,
    helicopter_available: bool = False,
    decision_mode: DecisionMode = "rule",
    onset_known: bool | None = None,
) -> Decision:
    ev = evaluate(durations_s, transfer_s, hospitals, c, phase, response_min=response_min, origin=origin,
                  helicopter_available=helicopter_available)
    lkw = lkw_minutes_ago
    p = race_to_p_lvo(race, c.lvo_sensitivity, c.lvo_specificity, c.lvo_prevalence)
    key, reason = choose(ev, c, race, lkw, anticoagulants, decision_mode, p)
    a, b = ev.a, ev.b
    rec = a if key == "drip_and_ship" else b
    lysis_possible = _lysis_ok(a.needle_min, lkw, anticoagulants, c) or _lysis_ok(b.needle_min, lkw, anticoagulants, c)
    lysis_at_rec = _lysis_ok(rec.needle_min, lkw, anticoagulants, c)
    saved_needle = (a.needle_min - rec.needle_min) if lysis_possible and lysis_at_rec else 0.0
    flags = window_flags(ev, c, lkw, anticoagulants, onset_known, rec)

    return Decision(
        recommended=key,
        recommended_hospital_id=rec.first.id,
        lvo_suspected=race is not None and race >= c.race_lvo_threshold,
        lysis_possible=lysis_possible,
        nearest_stroke_unit_id=a.first.id,
        nearest_thrombectomy_id=b.first.id,
        strategies=[_result(a, ev.same_hospital, lkw, anticoagulants, c, p),
                    _result(b, ev.same_hospital, lkw, anticoagulants, c, p)],
        baseline_hospital_id=a.first.id,
        minutes_saved_groin=_r(a.groin_min - rec.groin_min),
        minutes_saved_needle=_r(saved_needle),
        explanation=explain(ev, c, race, lkw, anticoagulants, reason, p=p, onset_known=onset_known, rec=rec),
        constants_version=constants_version,
        routing_provider=routing_provider,
        p_lvo=None if p is None else round(p, 3),
        decision_mode=decision_mode,
        time_profile=c.profile,
        helicopter_available=helicopter_available,
        recommended_transport_mode=rec.transport_mode,
        flags=flags,
    )


def explain(
    ev: Evaluation, c: TimeConstants, race: int | None, lkw: float | None, anticoagulants: bool | None, reason: str,
    *, p: float | None = None, onset_known: bool | None = None, rec: Plan | None = None,
) -> list[str]:
    """3-6 plain-English sentences with the numbers behind the recommendation."""
    a, b = ev.a, ev.b
    heli = ev.helicopter
    thr = c.race_lvo_threshold
    rec = rec or a
    out: list[str] = []
    pl = "" if p is None else f", p(LVO) ~{p:.0%}"
    if race is None:
        out.append("Stroke severity (RACE) is not yet assessed.")
    elif race >= thr:
        out.append(f"RACE {race} (>= {thr}{pl}): large-vessel occlusion suspected, thrombectomy may be needed.")
    else:
        out.append(f"RACE {race} (< {thr}{pl}): large-vessel occlusion unlikely, thrombolysis speed matters most.")

    if ev.same_hospital:
        out.append(f"Nearest stroke unit {a.first.name} is {a.drive_min:.0f} min away{_how(a.transport_mode, heli)} "
                   f"and offers both thrombolysis (~{a.needle_min:.0f} min) and thrombectomy (~{a.groin_min:.0f} min).")
    else:
        tr = " helicopter" if a.transfer_mode == "air" else ""
        out.append(f"Nearest stroke unit {a.first.name} is {a.drive_min:.0f} min away{_how(a.transport_mode, heli)}: "
                   f"thrombolysis at ~{a.needle_min:.0f} min, thrombectomy after{tr} transfer to {a.tc.name} "
                   f"at ~{a.groin_min:.0f} min.")
        out.append(f"Nearest thrombectomy center {b.first.name} is {b.drive_min:.0f} min away"
                   f"{_how(b.transport_mode, heli)}: thrombolysis at ~{b.needle_min:.0f} min, thrombectomy at "
                   f"~{b.groin_min:.0f} min.")
    out.append(reason)

    if anticoagulants is True:
        out.append("Anticoagulation reported: thrombolysis is contraindicated, confirm the drug and last dose.")
    elif lkw is not None:
        since = {True: "Onset", False: "Last known well"}.get(onset_known, "Onset / last known well")
        w = _evt_window(rec.groin_min, lkw, c)
        if lkw + a.needle_min > c.lysis_window_min:
            if w == "late":
                out.append(f"{since} {lkw:.0f} min ago: no thrombolysis (4.5 h window closed); thrombectomy only "
                           "in the late window (> 6 h), which requires advanced imaging (CT perfusion/MRI).")
            else:
                out.append(f"{since} {lkw:.0f} min ago: the 4.5 h thrombolysis window will be closed on arrival.")
        elif w == "late":
            out.append(f"{since} {lkw:.0f} min ago: groin puncture falls beyond 6 h, "
                       "so thrombectomy needs advanced imaging (CT perfusion/MRI).")
        else:
            out.append(f"{since} {lkw:.0f} min ago: thrombolysis window open until "
                       f"{c.lysis_window_min - lkw:.0f} min from now.")
    elif race is not None:
        out.append("Last-known-well time unknown: assuming thrombolysis is still possible, confirm on arrival.")

    if ev.offset_min > 0 and len(out) < 6:
        out.append(f"Times include {ev.response_min:.0f} min response and {c.on_scene_min:.0f} min on scene "
                   "(dispatch phase).")
    if heli and len(out) < 6:
        if rec.transport_mode == "air" or rec.transfer_mode == "air":
            out.append(f"Helicopter legs: {c.helicopter_dispatch_and_liftoff_min:.0f} min dispatch/liftoff + flight at "
                       f"{c.helicopter_cruise_kmh:.0f} km/h + {c.helicopter_landing_to_door_min:.0f} min landing to door.")
        else:
            out.append("Helicopter available but not faster than the road on these legs.")
    return out[:6]


def region_cell(lat: float, lng: float, decision: Decision) -> RegionCell:
    a, b = decision.strategies
    return RegionCell(
        lat=lat,
        lng=lng,
        best=decision.recommended,
        minutes_saved_groin=decision.minutes_saved_groin,
        needle_delay_min=_r(b.drive_to_first_min - a.drive_to_first_min),
        nearest_su_id=decision.nearest_stroke_unit_id,
        nearest_tc_id=decision.nearest_thrombectomy_id,
    )
