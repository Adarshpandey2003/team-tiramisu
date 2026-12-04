"""Deterministic last-known-well normalisation (app/triage/lkw.py)."""
import pytest

from app.triage.lkw import duration_minutes, english_number, normalize_lkw, parse_now, resolve_lkw

# 2026-12-03 14:30 in Berlin (CET, UTC+1)
NOW = "2026-12-03T13:30:00Z"


@pytest.mark.parametrize(
    ("phrase", "expected"),
    [
        ("at 2 pm", "2026-12-03T13:00:00Z"),
        ("at 2pm", "2026-12-03T13:00:00Z"),
        ("2:10 pm", "2026-12-03T13:10:00Z"),
        ("14:10", "2026-12-03T13:10:00Z"),
        ("at 2 o'clock", "2026-12-03T13:00:00Z"),
        ("around 2", "2026-12-03T13:00:00Z"),
        ("half an hour ago", "2026-12-03T13:00:00Z"),
        ("for two hours", "2026-12-03T11:30:00Z"),
        ("about an hour ago", "2026-12-03T12:30:00Z"),
        ("an hour ago or so", "2026-12-03T12:30:00Z"),
        ("an hour and a half ago", "2026-12-03T12:00:00Z"),
        ("one and a half hours ago", "2026-12-03T12:00:00Z"),
        ("20 minutes ago", "2026-12-03T13:10:00Z"),
        ("twenty minutes ago", "2026-12-03T13:10:00Z"),
        ("forty-five minutes ago", "2026-12-03T12:45:00Z"),
        ("forty five minutes ago", "2026-12-03T12:45:00Z"),
        ("a quarter of an hour ago", "2026-12-03T13:15:00Z"),
        ("three quarters of an hour ago", "2026-12-03T12:45:00Z"),
        ("last night at 10", "2026-12-02T21:00:00Z"),
        ("last night at 10 pm", "2026-12-02T21:00:00Z"),
        ("yesterday evening at 9", "2026-12-02T20:00:00Z"),
        ("half past one", "2026-12-03T12:30:00Z"),          # 13:30 local
        ("quarter past one", "2026-12-03T12:15:00Z"),
        ("a quarter to two", "2026-12-03T12:45:00Z"),
        ("around eleven", "2026-12-03T10:00:00Z"),
        ("since this morning at 7", "2026-12-03T06:00:00Z"),
        ("at eight this morning", "2026-12-03T07:00:00Z"),
        ("just now", NOW),
    ],
)
def test_resolves_phrases_relative_to_now(phrase, expected):
    assert normalize_lkw(phrase, NOW) == expected


def test_future_clock_time_means_yesterday():
    # 16:00 has not happened yet today (14:30) -> yesterday 16:00
    assert normalize_lkw("at 4 pm", NOW) == "2026-12-02T15:00:00Z"


def test_ambiguous_12h_hour_picks_most_recent_past():
    # "at 3" at 14:30: 15:00 is in the future -> 03:00 today
    assert normalize_lkw("at 3", NOW) == "2026-12-03T02:00:00Z"


@pytest.mark.parametrize("phrase", ["when he woke up this morning", "she woke up like this", "on waking up"])
def test_wake_up_without_bedtime_is_unknown(phrase):
    res = resolve_lkw(phrase, NOW)
    assert res.iso is None
    assert res.wake_up is True
    assert res.kind == "wake_up"


def test_wake_up_with_bedtime_uses_bedtime():
    res = resolve_lkw("went to bed at 10 pm, woke up like this this morning", NOW)
    assert res.iso == "2026-12-02T21:00:00Z"
    assert res.wake_up is True


@pytest.mark.parametrize("phrase", ["yesterday evening", "this morning", "since breakfast", "at lunchtime",
                                    "", "   ", None])
def test_vague_or_empty_is_none(phrase):
    assert normalize_lkw(phrase, NOW) is None


def test_summer_time_uses_cest():
    # 2026-07-01 14:00 CEST (UTC+2)
    assert normalize_lkw("at 1 pm", "2026-07-01T12:00:00Z") == "2026-07-01T11:00:00Z"


def test_iso_input_passes_through_and_naive_is_berlin():
    assert normalize_lkw("2026-12-03T14:00:00", NOW) == "2026-12-03T13:00:00Z"
    assert normalize_lkw("2026-12-03T12:00:00Z", NOW) == "2026-12-03T12:00:00Z"


def test_iso_in_the_future_is_clamped_to_now():
    assert normalize_lkw("2026-12-03T20:00:00Z", NOW) == NOW


def test_naive_now_is_utc():
    assert parse_now("2026-12-03T13:30:00").isoformat() == "2026-12-03T13:30:00+00:00"


def test_malformed_now_raises_value_error():
    with pytest.raises(ValueError):
        normalize_lkw("at 2 pm", "not a date")


@pytest.mark.parametrize(
    ("token", "value"),
    [("14", 14), ("1.5", 1.5), ("two", 2), ("an", 1), ("twenty", 20), ("forty-five", 45), ("twelve", 12),
     ("foo", None)],
)
def test_english_number(token, value):
    assert english_number(token) == value


def test_duration_minutes():
    assert duration_minutes("for two hours and 10 minutes") == 130
    assert duration_minutes("a quarter of an hour ago") == 15
    assert duration_minutes("a few minutes ago") == 5
    assert duration_minutes("two and a half hours ago") == 150
    assert duration_minutes("at breakfast") is None
