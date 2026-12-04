"""Deterministic routing decision engine (pure functions, no I/O).

Two strategies are always computed from the decision point t0:

A. drip-and-ship  - drive to the NEAREST stroke unit (SU), thrombolysis there; if the patient
                    needs thrombectomy (EVT) they are transferred to the thrombectomy center (TC)
                    nearest to that SU.
                    needle = drive_SU + DTN
                    groin  = drive_SU + DIDO + transfer_overhead + transfer_drive(SU->TC) + DTG_transfer
                    (if the nearest SU is itself a TC: groin = drive + DTG_direct, A == B)
B. mothership     - drive directly to the NEAREST TC.
                    needle = drive_TC + DTN
                    groin  = drive_TC + DTG_direct

Drives are multiplied by `ambulance_speed_factor`; phase="dispatch" adds response_to_scene +
on_scene to every needle/groin time. Baseline ("always nearest stroke unit") == strategy A.

Rule:
  RACE unknown            -> A  (re-evaluate on scene)
  RACE <  threshold       -> A  (fastest thrombolysis)
  RACE >= threshold       -> B  if groin saved > 0 and extra needle delay <= max_needle_delay_min
                          -> B  if groin saved > 0 and thrombolysis is not possible anyway
                          -> A  otherwise, and whenever B would arrive beyond the EVT window or
                                going direct would push needle time out of the lysis window.
"""
from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Literal

from app.routing.config import TimeConstants
from app.routing.models import Decision, Hospital, RegionCell, StrategyResult

TransferFn = Callable[[str, str], float]   # seconds between two hospitals
Phase = Literal["dispatch", "scene"]


class NoHospitalReachable(ValueError):
    """No stroke unit / thrombectomy center in the durations map."""


@dataclass(frozen=True)
class Plan:
    """Raw (unrounded) times in minutes from t0 for one strategy."""
    key: Literal["drip_and_ship", "mothership"]
    first: Hospital
    tc: Hospital
    drive_min: float
    transfer_drive_min: float | None
    needle_min: float          # time to needle if lysis were allowed
    groin_min: float


@dataclass(frozen=True)
class Evaluation:
    a: Plan
    b: Plan
    offset_min: float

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


def evaluate(
    durations_s: Mapping[str, float],
    transfer_s: TransferFn,
    hospitals: Iterable[Hospital] | Mapping[str, Hospital],
    c: TimeConstants,
    phase: Phase = "scene",
) -> Evaluation:
    """Compute strategies A and B (no recommendation yet)."""
    hs = _hmap(hospitals)
    f = c.ambulance_speed_factor
    drive = {hid: durations_s[hid] / 60.0 * f for hid in hs if durations_s.get(hid) is not None}
    sus = [hid for hid in drive if hs[hid].stroke_unit]
    tcs = [hid for hid in drive if hs[hid].thrombectomy]
    if not sus or not tcs:
        raise NoHospitalReachable("need at least one reachable stroke unit and one thrombectomy center")
    su_id = min(sus, key=lambda h: drive[h])
    tc_id = min(tcs, key=lambda h: drive[h])
    offset = c.response_to_scene_min + c.on_scene_min if phase == "dispatch" else 0.0

    su = hs[su_id]
    d_su = drive[su_id]
    if su.thrombectomy:
        a = Plan("drip_and_ship", su, su, d_su, None,
                 offset + d_su + c.door_to_needle_min, offset + d_su + c.door_to_groin_direct_min)
    else:
        all_tcs = [hid for hid, h in hs.items() if h.thrombectomy]
        transfer_min = {t: transfer_s(su_id, t) / 60.0 * f for t in all_tcs}
        tc_from_su = min(all_tcs, key=lambda t: transfer_min[t])
        t_drive = transfer_min[tc_from_su]
        groin = offset + d_su + c.door_in_door_out_min + c.transfer_overhead_min + t_drive + c.door_to_groin_transfer_min
        a = Plan("drip_and_ship", su, hs[tc_from_su], d_su, t_drive, offset + d_su + c.door_to_needle_min, groin)

    tc = hs[tc_id]
    d_tc = drive[tc_id]
    b = Plan("mothership", tc, tc, d_tc, None,
             offset + d_tc + c.door_to_needle_min, offset + d_tc + c.door_to_groin_direct_min)
    return Evaluation(a, b, offset)


def _lysis_ok(needle_min: float, lkw: float | None, anticoagulants: bool | None, c: TimeConstants) -> bool:
    if anticoagulants is True:
        return False
    return lkw is None or lkw + needle_min <= c.lysis_window_min


def _evt_ok(groin_min: float, lkw: float | None, c: TimeConstants) -> bool:
    return lkw is None or lkw + groin_min <= c.thrombectomy_window_min


def _label(p: Plan, same: bool) -> str:
    if p.key == "mothership":
        return f"Mothership: direct to {p.first.city} ({p.first.id})"
    if same:
        return f"Nearest stroke unit with thrombectomy: {p.first.city} ({p.first.id})"
    return f"Drip-and-ship via {p.first.city} ({p.first.id}) -> {p.tc.city} ({p.tc.id})"


def _result(p: Plan, same: bool, lkw: float | None, anticoag: bool | None, c: TimeConstants) -> StrategyResult:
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
    )


def choose(
    ev: Evaluation,
    c: TimeConstants,
    race: int | None,
    lkw: float | None,
    anticoagulants: bool | None,
) -> tuple[Literal["drip_and_ship", "mothership"], str]:
    """Apply the rule. Returns (strategy key, one-sentence reason)."""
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
    if race < thr:
        return "drip_and_ship", (f"RACE {race} is below {thr}, so a large-vessel occlusion is unlikely: "
                                 f"the nearest stroke unit, {a.first.name}, gives the fastest thrombolysis.")
    if not _evt_ok(b.groin_min, lkw, c):
        return "drip_and_ship", (f"Even going direct, groin puncture would be more than "
                                 f"{c.thrombectomy_window_min / 60:.0f} h after last-known-well, so thrombectomy "
                                 "offers no benefit: go to the nearest stroke unit.")
    if saved <= 0:
        return "drip_and_ship", ("Going direct would not reach thrombectomy any sooner than drip-and-ship, "
                                 f"so the nearest stroke unit, {a.first.name}, is the better choice.")
    if not lysis_a and not lysis_b:
        why = "the patient is anticoagulated" if anticoagulants is True else "the 4.5 h lysis window will be over"
        return "mothership", (f"Thrombolysis is not possible because {why}, so only thrombectomy counts: "
                              f"going direct to {b.first.name} saves {saved:.0f} min to groin puncture.")
    if lysis_a and not lysis_b:
        return "drip_and_ship", (f"Going direct would save {saved:.0f} min to thrombectomy but would push thrombolysis "
                                 f"beyond the 4.5 h window, so stop at {a.first.name} for lysis first.")
    if delay <= c.max_needle_delay_min:
        return "mothership", (f"Going direct to {b.first.name} saves {saved:.0f} min to thrombectomy and delays "
                              f"thrombolysis by only {delay:.0f} min (accepted limit {c.max_needle_delay_min:.0f} min).")
    return "drip_and_ship", (f"Going direct would save {saved:.0f} min to thrombectomy but delay thrombolysis by "
                             f"{delay:.0f} min, more than the accepted {c.max_needle_delay_min:.0f} min: "
                             f"stop at {a.first.name} first.")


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
) -> Decision:
    ev = evaluate(durations_s, transfer_s, hospitals, c, phase)
    lkw = lkw_minutes_ago
    key, reason = choose(ev, c, race, lkw, anticoagulants)
    a, b = ev.a, ev.b
    rec = a if key == "drip_and_ship" else b
    lysis_possible = _lysis_ok(a.needle_min, lkw, anticoagulants, c) or _lysis_ok(b.needle_min, lkw, anticoagulants, c)
    lysis_at_rec = _lysis_ok(rec.needle_min, lkw, anticoagulants, c)
    saved_needle = (a.needle_min - rec.needle_min) if lysis_possible and lysis_at_rec else 0.0

    return Decision(
        recommended=key,
        recommended_hospital_id=rec.first.id,
        lvo_suspected=race is not None and race >= c.race_lvo_threshold,
        lysis_possible=lysis_possible,
        nearest_stroke_unit_id=a.first.id,
        nearest_thrombectomy_id=b.first.id,
        strategies=[_result(a, ev.same_hospital, lkw, anticoagulants, c),
                    _result(b, ev.same_hospital, lkw, anticoagulants, c)],
        baseline_hospital_id=a.first.id,
        minutes_saved_groin=_r(a.groin_min - rec.groin_min),
        minutes_saved_needle=_r(saved_needle),
        explanation=explain(ev, c, race, lkw, anticoagulants, reason),
        constants_version=constants_version,
        routing_provider=routing_provider,
    )


def explain(
    ev: Evaluation, c: TimeConstants, race: int | None, lkw: float | None, anticoagulants: bool | None, reason: str
) -> list[str]:
    """3-6 plain-English sentences with the numbers behind the recommendation."""
    a, b = ev.a, ev.b
    thr = c.race_lvo_threshold
    out: list[str] = []
    if race is None:
        out.append("Stroke severity (RACE) is not yet assessed.")
    elif race >= thr:
        out.append(f"RACE {race} (>= {thr}): large-vessel occlusion suspected, thrombectomy may be needed.")
    else:
        out.append(f"RACE {race} (< {thr}): large-vessel occlusion unlikely, thrombolysis speed matters most.")

    if ev.same_hospital:
        out.append(f"Nearest stroke unit {a.first.name} is {a.drive_min:.0f} min away and offers both thrombolysis "
                   f"(~{a.needle_min:.0f} min) and thrombectomy (~{a.groin_min:.0f} min).")
    else:
        out.append(f"Nearest stroke unit {a.first.name} is {a.drive_min:.0f} min away: thrombolysis at "
                   f"~{a.needle_min:.0f} min, thrombectomy after transfer to {a.tc.name} at ~{a.groin_min:.0f} min.")
        out.append(f"Nearest thrombectomy center {b.first.name} is {b.drive_min:.0f} min away: thrombolysis at "
                   f"~{b.needle_min:.0f} min, thrombectomy at ~{b.groin_min:.0f} min.")
    out.append(reason)

    if anticoagulants is True:
        out.append("Anticoagulation reported: thrombolysis is contraindicated, confirm the drug and last dose.")
    elif lkw is not None:
        best_groin = min(a.groin_min, b.groin_min)
        if lkw + a.needle_min > c.lysis_window_min:
            out.append(f"Last known well {lkw:.0f} min ago: the 4.5 h thrombolysis window will be closed on arrival.")
        elif lkw + best_groin > c.thrombectomy_simple_window_min:
            out.append(f"Last known well {lkw:.0f} min ago: groin puncture falls beyond 6 h, "
                       "so thrombectomy needs advanced imaging (CT perfusion/MRI).")
        else:
            out.append(f"Last known well {lkw:.0f} min ago: thrombolysis window open until "
                       f"{c.lysis_window_min - lkw:.0f} min from now.")
    elif race is not None:
        out.append("Last-known-well time unknown: assuming thrombolysis is still possible, confirm on arrival.")

    if ev.offset_min > 0 and len(out) < 6:
        out.append(f"Times include {c.response_to_scene_min:.0f} min response and {c.on_scene_min:.0f} min on scene "
                   "(dispatch phase).")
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
