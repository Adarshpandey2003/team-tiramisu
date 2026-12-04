"""Deterministic ask-next checklist (app/triage/checklist.py) + LLM-question merge (extractor)."""
from app.triage import checklist as cl
from app.triage.extractor import apply_llm_question
from app.triage.schema import StrokeSigns, TriageExtraction

NOW = "2026-12-03T13:30:00Z"


def complete() -> TriageExtraction:
    return TriageExtraction(
        stroke_signs=StrokeSigns(face=True, arm=True, speech=False),
        last_known_well="at 2 pm",
        onset_witnessed=True,
        wake_up_stroke=False,
        age=74,
        anticoagulants=False,
        location_text="Burgstrasse 12, Salzwedel",
    )


def fields(items):
    return [i.field for i in items]


def test_empty_extraction_full_order():
    items = cl.build_ask_next(TriageExtraction())
    assert fields(items) == [
        "location_text", "last_known_well", "stroke_signs.face", "stroke_signs.arm",
        "stroke_signs.speech", "anticoagulants", "age",
    ]
    assert [i.priority for i in items] == list(range(1, 8))
    assert items[0].question == cl.Q_LOCATION
    assert all(i.question for i in items)


def test_complete_extraction_asks_nothing():
    assert cl.build_ask_next(complete(), "2026-12-03T13:00:00Z") == []


def test_location_known_lkw_first():
    ex = TriageExtraction(location_text="Am Markt 3, Gardelegen")
    assert cl.build_ask_next(ex)[0].field == "last_known_well"
    assert cl.build_ask_next(ex)[0].question == cl.Q_LKW


def test_unresolvable_lkw_phrase_counts_as_missing_with_precise_question():
    ex = complete().model_copy(update={"last_known_well": "yesterday evening"})
    items = cl.build_ask_next(ex, lkw_iso=None)
    assert fields(items) == ["last_known_well"]
    assert items[0].question == cl.Q_LKW_VAGUE


def test_wake_up_asks_for_bedtime():
    ex = complete().model_copy(update={"last_known_well": "when he woke up", "wake_up_stroke": True,
                                       "onset_witnessed": False})
    items = cl.build_ask_next(ex, lkw_iso=None)
    assert items[0].field == "last_known_well"
    assert items[0].question == cl.Q_LKW_WAKE_UP


def test_resolved_lkw_but_unknown_witness_asks_onset():
    ex = complete().model_copy(update={"onset_witnessed": None})
    assert fields(cl.build_ask_next(ex, "2026-12-03T13:00:00Z")) == ["onset_witnessed"]


def test_fast_signs_before_anticoagulants_before_age():
    ex = complete().model_copy(update={"stroke_signs": StrokeSigns(face=True), "anticoagulants": None, "age": None})
    assert fields(cl.build_ask_next(ex, "2026-12-03T13:00:00Z")) == [
        "stroke_signs.arm", "stroke_signs.speech", "anticoagulants", "age",
    ]


def test_false_signs_are_not_missing():
    ex = complete().model_copy(update={"stroke_signs": StrokeSigns(face=False, arm=False, speech=False)})
    assert cl.build_ask_next(ex, "2026-12-03T13:00:00Z") == []


def test_fast_positive():
    assert cl.fast_positive(TriageExtraction(stroke_signs=StrokeSigns(arm=True))) is True
    assert cl.fast_positive(TriageExtraction(stroke_signs=StrokeSigns(speech=True))) is True
    assert cl.fast_positive(TriageExtraction(stroke_signs=StrokeSigns(leg=True, gaze=True))) is False
    assert cl.fast_positive(TriageExtraction(stroke_signs=StrokeSigns(face=False))) is False
    assert cl.fast_positive(TriageExtraction()) is False


def test_question_topic():
    assert cl.question_topic("Where exactly is your husband right now?") == "location_text"
    assert cl.question_topic("What time was he last completely normal?") == "last_known_well"
    assert cl.question_topic("Ask him to smile: does one side of his mouth droop?") == "stroke_signs.face"
    assert cl.question_topic("Does she take any blood thinners?") == "anticoagulants"
    assert cl.question_topic("How old is your mother?") == "age"
    assert cl.question_topic("Is everything okay?") is None
    assert cl.question_topic("Did anyone see it happen?") == "onset_witnessed"
    assert cl.question_topic("Ask her to raise both arms: does one drift down?") == "stroke_signs.arm"
    assert cl.question_topic("Is his speech slurred?") == "stroke_signs.speech"
    assert cl.question_topic(None) is None


def test_llm_question_used_only_when_it_matches_top_field():
    items = cl.build_ask_next(TriageExtraction())           # top = location_text
    same = apply_llm_question(items, "What is your exact address in Salzwedel?")
    assert same[0].question == "What is your exact address in Salzwedel?"
    assert same[0].field == "location_text" and same[1:] == items[1:]

    other = apply_llm_question(items, "Does he take blood thinners?")   # about a lower-priority field
    assert other == items

    too_long = apply_llm_question(items, "Where " + "very " * 60 + "exactly?")
    assert too_long == items
    assert apply_llm_question(items, None) == items
    assert apply_llm_question([], "Where are you?") == []
