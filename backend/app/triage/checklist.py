"""Deterministic "ask next" checklist: which information is still missing from the call, in clinical order.

Priority (fixed): location -> last-known-well / onset -> FAST signs (face, arm, speech) -> anticoagulants -> age.
The LLM may *phrase* the first question (see `extractor.py`), but which field comes first is decided here.
"""
from __future__ import annotations

import re

from app.triage.schema import AskNextItem, TriageExtraction

Q_LOCATION = "Where exactly is the patient? Please give me the town, street and house number."
Q_LKW = "When was the patient last seen without any symptoms? What time was that?"
Q_LKW_WAKE_UP = "When was the patient last seen well? What time did they go to bed?"
Q_LKW_VAGUE = "Can you tell me more exactly what time the patient was last completely normal?"
Q_ONSET_WITNESSED = "Did anyone actually see the symptoms start?"
Q_FACE = "Please ask the patient to smile: does one side of the mouth droop?"
Q_ARM = "Please ask the patient to raise both arms in front of them: does one arm drift down?"
Q_SPEECH = "Please ask the patient to repeat a simple sentence: is the speech slurred or strange?"
Q_ANTICOAGULANTS = "Does the patient take blood thinners, for example warfarin, Eliquis or Xarelto?"
Q_AGE = "How old is the patient?"

FAST_FIELDS = ("face", "arm", "speech")

# Regexes used to decide whether a free-text (LLM) question is about a given checklist field.
FIELD_PATTERNS: dict[str, tuple[str, ...]] = {
    "location_text": (r"\bwhere\b", r"\baddress\b", r"\bstreet\b", r"house number", r"\btown\b", r"\bvillage\b",
                      r"\blocation\b", r"\blocated\b"),
    "last_known_well": (r"\bwhen\b", r"what time", r"\bo'?clock\b", r"last (seen|known|normal|well)",
                        r"\bbed\b", r"how long", r"\bsince\b"),
    "onset_witnessed": (r"\b(see|saw|seen)\b(?! (well|normal|without))", r"\bwitness", r"\bwith (him|her|them)\b",
                        r"\bpresent\b", r"\bhappen"),
    "stroke_signs.face": (r"\bsmile\b", r"\bface\b|\bfacial\b", r"\bmouth\b", r"\bdroop"),
    "stroke_signs.arm": (r"\barms?\b", r"\braise\b|\blift\b"),
    "stroke_signs.speech": (r"\bspeak", r"\bspeech\b", r"\bsentence\b", r"\btalk", r"\bslurr", r"\bwords?\b"),
    "anticoagulants": (r"blood[- ]thinner", r"anticoagul", r"warfarin|marcumar|eliquis|xarelto|pradaxa",
                       r"\bmedication|\bmedicine", r"\btablets?\b|\bpills?\b"),
    "age": (r"how old", r"\bage\b", r"\byears? old\b", r"\bborn\b"),
}


def fast_positive(extraction: TriageExtraction) -> bool:
    """True if any FAST sign (face, arm, speech) was reported as present."""
    s = extraction.stroke_signs
    return any(getattr(s, f) is True for f in FAST_FIELDS)


def build_ask_next(extraction: TriageExtraction, lkw_iso: str | None = None) -> list[AskNextItem]:
    """Ordered list of missing information. `lkw_iso` is the Python-normalised LKW (see `lkw.py`);
    a LKW phrase that could not be resolved to a time still counts as missing."""
    items: list[tuple[str, str]] = []

    if not (extraction.location_text or "").strip():
        items.append(("location_text", Q_LOCATION))

    if lkw_iso is None:
        if extraction.wake_up_stroke:
            items.append(("last_known_well", Q_LKW_WAKE_UP))
        elif (extraction.last_known_well or "").strip():
            items.append(("last_known_well", Q_LKW_VAGUE))
        else:
            items.append(("last_known_well", Q_LKW))
    elif extraction.onset_witnessed is None and not extraction.wake_up_stroke:
        items.append(("onset_witnessed", Q_ONSET_WITNESSED))

    signs = extraction.stroke_signs
    for f, q in (("face", Q_FACE), ("arm", Q_ARM), ("speech", Q_SPEECH)):
        if getattr(signs, f) is None:
            items.append((f"stroke_signs.{f}", q))

    if extraction.anticoagulants is None:
        items.append(("anticoagulants", Q_ANTICOAGULANTS))
    if extraction.age is None:
        items.append(("age", Q_AGE))

    return [AskNextItem(field=f, question=q, priority=i) for i, (f, q) in enumerate(items, start=1)]


def question_topic(question: str | None) -> str | None:
    """Best-matching checklist field for a free-text English question, or None if unclear/ambiguous."""
    if not question or not question.strip():
        return None
    q = question.lower()
    scores = {f: sum(1 for p in pats if re.search(p, q)) for f, pats in FIELD_PATTERNS.items()}
    best = max(scores.values())
    if best == 0:
        return None
    winners = [f for f, s in scores.items() if s == best]
    return winners[0] if len(winners) == 1 else None
