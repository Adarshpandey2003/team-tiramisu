"""Deterministic rule-based assistant: Python port of frontend/mock/assistant.ts.

Answers when the LLM is the mock, unavailable, too slow or returns invalid JSON twice (reported as provider "rules").
Same intents, thresholds and follow-up suggestions as the teammate's mock. Explains the routing, never changes it.
Runs locally, so it may use the case's age for the handover (the LLM never gets it).
"""
from __future__ import annotations

import re
from datetime import datetime

from app.assistant.facts import (BP_ESCALATE, LYSIS_BP_MAX, SIGN_LABELS, SUGAR_HIGH, SUGAR_LOW, clock, constants,
                                 hospital_name, lvo_suspected, minutes_since_lkw, num, target_hospital_id)
from app.assistant.models import AssistantTurn, VitalSigns
from app.cases.models import Case

RULES_PROVIDER, RULES_MODEL = "rules", "assistant-rules-v1"

# First match wins: "Which blood pressure is too high for lysis?" is about pressure, "What should I tell the
# hospital?" a handover.
INTENTS: list[tuple[str, re.Pattern[str]]] = [(k, re.compile(p, re.IGNORECASE)) for k, p in [
    ("handover", r"\btell\b|what (do|should) i say|phone|pre-?alert|hand ?over|report|summar|übergabe|voranmeld"),
    ("pressure", r"pressure|\bbp\b|\brr\b|hypertens|systol|diastol"),
    ("sugar", r"sugar|glucose|\bbz\b|hypogly"),
    ("thinners", r"thinner|anticoag|\bdoac|apixaban|rivaroxaban|edoxaban|dabigatran|marcumar|warfarin|heparin"),
    ("race", r"\brace\b|score|occlusion|\blvo\b"),
    ("lysis", r"lysis|thromboly|alteplase|tenecteplase|window|too late|time left"),
    ("hospital", r"hospital|clinic|why (this|here|there)|where|thrombectomy|stroke unit|transfer"),
]]

NEXT: dict[str, list[str]] = {
    "lysis": ["Which blood pressure is too high for lysis?", "Why this hospital?", "What should I tell the hospital?"],
    "hospital": ["Is thrombolysis still possible?", "What should I tell the hospital?",
                 "What does the RACE score mean here?"],
    "handover": ["Is thrombolysis still possible?", "Why this hospital?"],
    "pressure": ["Is thrombolysis still possible?", "What should I tell the hospital?"],
    "sugar": ["Which blood pressure is too high for lysis?", "What should I tell the hospital?"],
    "thinners": ["Is thrombolysis still possible?", "Why this hospital?"],
    "race": ["Why this hospital?", "Is thrombolysis still possible?"],
    "help": ["Is thrombolysis still possible?", "Why this hospital?", "What should I tell the hospital?"],
}


def intent_of(question: str) -> str:
    return next((k for k, pat in INTENTS if pat.search(question)), "help")


def fmt_minutes(minutes: float) -> str:
    """Same as fmtMinutes in frontend/src/lib/format.ts: '45 min', '2:05 h'."""
    m = round(minutes)
    sign, a = ("−" if m < 0 else ""), abs(m)
    return f"{sign}{a} min" if a < 60 else f"{sign}{a // 60}:{a % 60:02d} h"


def pressure_line(v: VitalSigns) -> str | None:
    if v.sys is None or v.dia is None:
        return None
    bp = f"{num(v.sys)}/{num(v.dia)} mmHg"
    if v.sys > BP_ESCALATE[0] or v.dia > BP_ESCALATE[1]:
        return f"Measured **{bp}**: above {BP_ESCALATE[0]}/{BP_ESCALATE[1]}. Lower it, carefully, as your protocol says."
    if v.sys > LYSIS_BP_MAX[0] or v.dia > LYSIS_BP_MAX[1]:
        return (f"Measured **{bp}**: above {LYSIS_BP_MAX[0]}/{LYSIS_BP_MAX[1]}. "
                "Thrombolysis cannot start until it is lower.")
    return f"Measured **{bp}**: low enough for thrombolysis."


def sugar_line(v: VitalSigns) -> str | None:
    if v.sugar is None:
        return None
    s = num(v.sugar)
    if v.sugar < SUGAR_LOW:
        return f"Blood sugar **{s} mg/dL** is low: treat it first. Low sugar can look like a stroke."
    if v.sugar > SUGAR_HIGH:
        return f"Blood sugar **{s} mg/dL** is very high: that can look like a stroke too."
    return f"Blood sugar **{s} mg/dL** is in range."


def follow_ups(intent: str, messages: list[AssistantTurn], limit: int = 2) -> list[str]:
    asked = {m.content.strip().lower() for m in messages if m.role == "user"}
    return [s for s in NEXT[intent] if s.lower() not in asked][:limit]


def rules_reply(case: Case, messages: list[AssistantTurn], vitals: VitalSigns | None,
                now: datetime) -> tuple[str, list[str]]:
    """(markdown reply, up to two follow-ups the crew has not asked yet) for the last question in `messages`."""
    v = vitals or VitalSigns()
    c = constants(case)
    intent = intent_of(messages[-1].content if messages else "")
    target = hospital_name(target_hospital_id(case))
    elapsed = minutes_since_lkw(case, now)
    lvo = lvo_suspected(case, c)
    window = c.lysis_window_min
    lines: list[str | None] = []

    if intent == "lysis":
        if elapsed is None:
            lines += ["**Unknown: last known well is not recorded.** The window cannot be counted without it.",
                      "Ask when the patient was last seen well. For a stroke noticed on waking, that is when they "
                      "went to sleep. Enter it on the case page."]
        elif elapsed > window:
            lines += [f"**Not by the clock.** Last known well was {fmt_minutes(elapsed)} ago, past the "
                      f"{fmt_minutes(window)} window.",
                      f"RACE {case.race_score} suggests an occlusion: thrombectomy can still help up to 24 h after "
                      "onset, so the destination still matters." if lvo else
                      "Thrombectomy can still help up to 24 h after onset when an occlusion is suspected. "
                      "Score RACE if you have not."]
        else:
            lines += [f"**Yes, by the clock: {fmt_minutes(window - elapsed)} left** in the {fmt_minutes(window)} "
                      f"window. Last known well was {fmt_minutes(elapsed)} ago.",
                      "**But the caller reported blood thinners.** That usually rules thrombolysis out; the hospital "
                      "decides once it knows the drug and the last dose." if case.anticoagulants is True else
                      "Blood thinners are unknown. Ask: they can rule thrombolysis out."
                      if case.anticoagulants is None else None,
                      pressure_line(v) or f"Blood pressure must be below {LYSIS_BP_MAX[0]}/{LYSIS_BP_MAX[1]} mmHg "
                                          "before it starts.",
                      sugar_line(v),
                      "The hospital decides after imaging."]
    elif intent == "hospital":
        d = case.decision
        if not d or not target:
            lines.append("There is no routing decision yet. It comes with the dispatch and updates once RACE is "
                         "scored.")
        else:
            strategy = next((s for s in d.strategies if s.key == d.recommended), None)
            lines.append(f"**{hospital_name(d.recommended_hospital_id)}**"
                         f"{': ' + strategy.label.lower() if strategy else ''}. The routing rules chose it because:")
            lines.append("\n".join(f"- {e}" for e in d.explanation))
            if target_hospital_id(case) != d.recommended_hospital_id:
                lines.append(f"The pre-alert went to **{target}**. To reroute it, send it again on the case page.")
            lines.append("The decision is the routing engine’s, not mine. It updates when RACE or the time changes.")
    elif intent == "handover":
        ex = case.extraction
        signs = [label.lower() for k, label in SIGN_LABELS.items()
                 if ex is not None and getattr(ex.stroke_signs, k) is True]
        taken = [x for x in (
            f"BP {num(v.sys)}/{num(v.dia)}" if v.sys is not None and v.dia is not None else None,
            f"sugar {num(v.sugar)} mg/dL" if v.sugar is not None else None,
            f"SpO₂ {num(v.spo2)} %" if v.spo2 is not None else None) if x]
        anticoag = "unknown" if case.anticoagulants is None else ("yes" if case.anticoagulants else "no")
        race = ("RACE not scored" if case.race_score is None else
                f"RACE {case.race_score}{', occlusion suspected' if lvo else ''}")
        items = [f"- Case {case.id}, {'age unknown' if case.age is None else f'{case.age} years'}, "
                 f"blood thinners: {anticoag}",
                 f"- Last known well {'unknown' if elapsed is None else f'{clock(case.lkw_iso)}, {fmt_minutes(elapsed)} ago'}",
                 f"- {race}",
                 f"- Signs: {', '.join(signs)}" if signs else None,
                 f"- Vitals: {', '.join(taken) if taken else 'not taken yet'}"]
        lines += [f"**For {target or 'the hospital'}**, in this order:", "\n".join(i for i in items if i),
                  "The sealed pre-alert does not carry vitals yet: say them on the phone."]
    elif intent == "pressure":
        lines += [f"**Above {LYSIS_BP_MAX[0]}/{LYSIS_BP_MAX[1]} mmHg** thrombolysis cannot start until it is lower. "
                  f"**Above {BP_ESCALATE[0]}/{BP_ESCALATE[1]}**, lower it, carefully, as your protocol says.",
                  pressure_line(v) or "No blood pressure on this tablet yet. Enter it under Vitals and ask again."]
    elif intent == "sugar":
        lines += [f"Check it early: **below {SUGAR_LOW} mg/dL**, treat it first, because low sugar can look like a "
                  f"stroke. **Above {SUGAR_HIGH}**, it can mimic one too.",
                  sugar_line(v) or "No blood sugar on this tablet yet. Enter it under Vitals and ask again."]
    elif intent == "thinners":
        lines.append(
            "The caller said **yes**. Thrombolysis is usually ruled out; tell the hospital the drug and the last dose "
            "if you can find them. Thrombectomy is still possible." if case.anticoagulants is True else
            "The caller said **no**. Nothing in the case rules thrombolysis out on that ground."
            if case.anticoagulants is False else
            "**Unknown.** Ask the patient or family, and look for a medication list or pill box: it decides whether "
            "thrombolysis is possible.")
    elif intent == "race":
        thr = c.race_lvo_threshold
        lines.append(
            "RACE is not scored yet. Score its five items on the case page: face, arm, leg, head and eyes, and speech "
            "or neglect (0 to 9)." if case.race_score is None else
            f"**RACE {case.race_score} of 9: large-vessel occlusion suspected** ({thr} or more). Such a patient may "
            "need thrombectomy, which only some hospitals do. That is why the routing weighs going straight to a "
            "thrombectomy centre." if lvo else
            f"**RACE {case.race_score} of 9: no occlusion suspected** (below {thr}). The fastest thrombolysis matters "
            "most, so the nearest stroke unit is usually right.")
    else:
        lines += ["I explain this case and the stroke protocol: the thrombolysis window, why this hospital, the RACE "
                  "score, the blood pressure and sugar limits, and what to tell the hospital.",
                  "I don’t change the routing or make treatment decisions. Follow your protocol."]

    return "\n\n".join(x for x in lines if x), follow_ups(intent, messages)
