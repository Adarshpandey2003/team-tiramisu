"""Deterministic case facts for the crew assistant (golden rule: Python computes facts and thresholds, the LLM only
phrases them).

`build_facts()` is the ONLY case context that reaches the LLM. Minimised on purpose: no address_text, no
callback_number, no coordinates or location text, no transcript, no exact age, no unit id. DeepSeek is a non-EU cloud
API used in development with synthetic data only; production runs the same prompt on a local model.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.assistant.models import VitalSigns
from app.cases.models import Case
from app.privacy.relay import parse_iso
from app.routing import service as routing_service
from app.routing.config import TimeConstants, get_time_constants

TZ = ZoneInfo("Europe/Berlin")

# Demo thresholds, the same as frontend/mock/assistant.ts. Follow the local protocol in real use.
LYSIS_BP_MAX = (185, 110)       # systolic/diastolic above this: thrombolysis cannot start
BP_ESCALATE = (220, 120)        # above this: lower it carefully per protocol
SUGAR_LOW = 60                  # mg/dL; below: treat first (stroke mimic)
SUGAR_HIGH = 400                # mg/dL; above: can mimic a stroke
SPO2_LOW = 94                   # %; below: give oxygen per protocol

SIGN_LABELS = {"face": "Face drooping", "arm": "Arm weakness", "speech": "Speech problems", "leg": "Leg weakness",
               "gaze": "Eyes turned to one side", "vision": "Vision loss", "neglect": "Ignores one side"}


def constants(case: Case) -> TimeConstants:
    try:
        return get_time_constants(case.time_profile)
    except Exception:  # missing/broken YAML must not break the assistant
        return TimeConstants()


def hospital_name(hospital_id: str | None) -> str | None:
    if not hospital_id:
        return None
    h = routing_service.get_hospital(hospital_id)
    return h.name if h else hospital_id


def clock(value: str | None) -> str | None:
    """ISO time -> local 'HH:MM' (Europe/Berlin), None if missing or unparsable."""
    if not value:
        return None
    try:
        return parse_iso(value).astimezone(TZ).strftime("%H:%M")
    except ValueError:
        return None


def minutes_since_lkw(case: Case, now: datetime) -> float | None:
    if not case.lkw_iso:
        return None
    try:
        return max(0.0, (now - parse_iso(case.lkw_iso)).total_seconds() / 60)
    except ValueError:
        return None


def target_hospital_id(case: Case) -> str | None:
    """Where the crew is heading, as on the map: the pre-alerted hospital, else the current recommendation."""
    return case.prealert_hospital_id or case.target_hospital_id or (
        case.decision.recommended_hospital_id if case.decision else None)


def lvo_suspected(case: Case, c: TimeConstants) -> bool:
    return case.race_score is not None and case.race_score >= c.race_lvo_threshold


def bp_verdict(v: VitalSigns) -> str | None:
    if v.sys is None or v.dia is None:
        return None
    if v.sys > BP_ESCALATE[0] or v.dia > BP_ESCALATE[1]:
        return "above_220_120_lower_carefully_per_protocol"
    if v.sys > LYSIS_BP_MAX[0] or v.dia > LYSIS_BP_MAX[1]:
        return "above_185_110_too_high_to_start_thrombolysis"
    return "low_enough_for_thrombolysis"


def sugar_verdict(v: VitalSigns) -> str | None:
    if v.sugar is None:
        return None
    if v.sugar < SUGAR_LOW:
        return "low_treat_first_can_mimic_stroke"
    if v.sugar > SUGAR_HIGH:
        return "very_high_can_mimic_stroke"
    return "in_range"


def spo2_verdict(v: VitalSigns) -> str | None:
    if v.spo2 is None:
        return None
    return "low_below_94" if v.spo2 < SPO2_LOW else "ok"


def num(x: float | None) -> float | int | None:
    """Vitals as typed: 190.0 -> 190."""
    if x is None:
        return None
    return int(x) if float(x).is_integer() else round(x, 1)


def _window(window_min: float, elapsed: float | None) -> dict[str, Any]:
    if elapsed is None:
        return {"hours": round(window_min / 60, 1), "status": "unknown (last known well not recorded)"}
    left = window_min - elapsed
    return ({"hours": round(window_min / 60, 1), "open": True, "minutes_left": round(left)} if left >= 0 else
            {"hours": round(window_min / 60, 1), "open": False, "closed_minutes_ago": round(-left)})


def _round(x: float | None) -> int | None:
    return None if x is None else round(x)


def build_facts(case: Case, vitals: VitalSigns | None, now: datetime) -> dict[str, Any]:
    """Minimised, LLM-safe facts of one case. Every number and verdict here is computed in Python."""
    c = constants(case)
    v = vitals or VitalSigns()
    elapsed = minutes_since_lkw(case, now)
    ex = case.extraction
    signs = ex.stroke_signs.model_dump() if ex else {}
    d = case.decision

    facts: dict[str, Any] = {
        "now_local": now.astimezone(TZ).strftime("%H:%M"),
        "case": {"id": case.id, "status": case.status,
                 "age": "not shared with the assistant (privacy); the crew knows it"},
        "stroke_signs": {
            "present": [SIGN_LABELS[k] for k, val in signs.items() if val is True and k in SIGN_LABELS],
            "absent": [SIGN_LABELS[k] for k, val in signs.items() if val is False and k in SIGN_LABELS],
            "possible_mimics_from_call": list(ex.stroke_mimic_hints) if ex else [],
        },
        "race": None if case.race_score is None else {
            "score": case.race_score, "max": 9, "lvo_threshold": c.race_lvo_threshold,
            "lvo_suspected": lvo_suspected(case, c),
            "p_lvo": round(d.p_lvo, 2) if d and d.p_lvo is not None else None,
            "items": case.race_items.model_dump() if case.race_items else None,
        },
        "last_known_well": {
            "known": elapsed is not None,
            "clock_local": clock(case.lkw_iso),
            "minutes_ago": _round(elapsed),
            "onset_witnessed": ex.onset_witnessed if ex else None,
            "wake_up_stroke": ex.wake_up_stroke if ex else None,
        },
        "windows_by_the_clock": {
            "thrombolysis": _window(c.lysis_window_min, elapsed),
            "thrombectomy_standard": _window(c.thrombectomy_simple_window_min, elapsed),
            "thrombectomy_late_needs_advanced_imaging": _window(c.thrombectomy_window_min, elapsed),
        },
        "anticoagulants": {True: "yes (caller reported blood thinners)", False: "no",
                           None: "unknown"}[case.anticoagulants],
        "vitals": {
            "blood_pressure": (None if v.sys is None or v.dia is None else
                               {"value": f"{num(v.sys)}/{num(v.dia)} mmHg", "verdict": bp_verdict(v)}),
            "blood_sugar": None if v.sugar is None else {"value": f"{num(v.sugar)} mg/dL",
                                                         "verdict": sugar_verdict(v)},
            "spo2": None if v.spo2 is None else {"value": f"{num(v.spo2)} %", "verdict": spo2_verdict(v)},
            "not_taken": [k for k, val in (("blood pressure", v.sys is not None and v.dia is not None),
                                           ("blood sugar", v.sugar is not None), ("SpO2", v.spo2 is not None))
                          if not val],
        },
        "thresholds": {
            "thrombolysis_bp_max_mmHg": f"{LYSIS_BP_MAX[0]}/{LYSIS_BP_MAX[1]}",
            "lower_bp_carefully_above_mmHg": f"{BP_ESCALATE[0]}/{BP_ESCALATE[1]}",
            "blood_sugar_low_below_mg_dL": SUGAR_LOW, "blood_sugar_very_high_above_mg_dL": SUGAR_HIGH,
            "spo2_low_below_percent": SPO2_LOW,
        },
        "decision": None,
        "prealert": {
            "heading_to": hospital_name(target_hospital_id(case)),
            "sent": case.prealert_hospital_id is not None,
            "sent_to": hospital_name(case.prealert_hospital_id),
            "sent_at_local": clock(case.timestamps.prealert),
            "note": "the sealed pre-alert carries case id, RACE, LVO suspicion, last known well, blood thinners, "
                    "ETA and strategy; no vitals, no age, no address",
        },
    }
    if d:
        facts["decision"] = {
            "note": "made by the routing engine; minutes are from the moment it was computed",
            "recommended_strategy": d.recommended,
            "recommended_hospital": hospital_name(d.recommended_hospital_id),
            "recommended_transport": d.recommended_transport_mode or "ground",
            "lvo_suspected": d.lvo_suspected,
            "lysis_possible": d.lysis_possible,
            "nearest_stroke_unit": hospital_name(d.nearest_stroke_unit_id),
            "nearest_thrombectomy_centre": hospital_name(d.nearest_thrombectomy_id),
            "minutes_saved_to_thrombectomy_vs_nearest_stroke_unit": _round(d.minutes_saved_groin),
            "minutes_saved_to_thrombolysis_vs_nearest_stroke_unit": _round(d.minutes_saved_needle),
            "decision_mode": d.decision_mode, "time_profile": d.time_profile,
            "helicopter_available": d.helicopter_available,
            "strategies": [{
                "key": s.key, "label": s.label, "recommended": s.key == d.recommended,
                "first_hospital": hospital_name(s.first_hospital_id),
                "thrombectomy_hospital": hospital_name(s.thrombectomy_hospital_id),
                "transport": s.transport_mode or "ground",
                "minutes_to_first_hospital": _round(s.drive_to_first_min),
                "transfer_minutes": _round(s.transfer_drive_min), "transfer_transport": s.transfer_mode,
                "minutes_to_thrombolysis": _round(s.needle_min),
                "minutes_to_thrombectomy": _round(s.groin_min),
                "thrombectomy_window_at_groin": s.thrombectomy_window,
            } for s in d.strategies],
            "explanation": list(d.explanation),
            "flags": list(d.flags),
        }
    return facts
