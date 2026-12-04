"""Deterministic normalisation of last-known-well (LKW) phrases from English-language emergency calls.

The LLM copies the phrase as spoken ("at 2 pm", "half an hour ago"); this module turns it into an
ISO-8601 UTC timestamp relative to the client's clock (`now_iso`), interpreting wall-clock times in
Europe/Berlin. No LLM arithmetic: the time window for thrombolysis depends on this value.

Rules
- Explicit clock times ("14:10", "at 2 pm", "2:10 pm", "half past two", "last night at 10") resolve to the most
  recent matching moment that is not in the future (5 min tolerance, then clamped to now). 12-hour values
  without am/pm or a day part ("around 3") pick the most recent of 03:00 / 15:00.
- Durations ("20 minutes ago", "for two hours", "an hour and a half ago") are subtracted from now.
- Wake-up phrases ("when he woke up this morning") are a wake-up stroke: exact LKW unknown -> None, unless a
  bedtime is given ("went to bed at 10 pm") which then *is* the LKW.
- Vague phrases ("yesterday evening", "this morning", "since breakfast") -> None. The checklist will ask for a
  precise time.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

BERLIN = ZoneInfo("Europe/Berlin")
FUTURE_TOLERANCE = timedelta(minutes=5)

_UNITS = {
    "zero": 0, "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "couple": 2,
}
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
         "ninety": 90}
_DIGIT_WORDS = "one|two|three|four|five|six|seven|eight|nine"


def english_number(token: str) -> float | None:
    """'14' -> 14, '1.5' -> 1.5, 'two' -> 2, 'forty-five' / 'forty five' -> 45, 'an' -> 1."""
    t = token.strip().lower()
    if re.fullmatch(r"\d+([.,]\d+)?", t):
        return float(t.replace(",", "."))
    if t in _UNITS:
        return float(_UNITS[t])
    if t in _TENS:
        return float(_TENS[t])
    m = re.fullmatch(r"([a-z]+)[- ]([a-z]+)", t)
    if m and m.group(1) in _TENS and m.group(2) in _UNITS and _UNITS[m.group(2)] < 10 and m.group(2) not in ("a", "an", "couple"):
        return float(_TENS[m.group(1)] + _UNITS[m.group(2)])
    return None


# A number token: digits, a word, or a hyphenated compound ("forty-five"; "forty five" is joined in _prep).
_NUM = r"(\d+(?:\.\d+)?|[a-z]+(?:-[a-z]+)?)"
_DURATION_UNIT = r"(?:hours?|hrs?|h|minutes?|mins?)\b"


def _prep(text: str) -> str:
    t = " ".join(text.lower().split())
    t = re.sub(rf"\b(twenty|thirty|forty|fifty) ({_DIGIT_WORDS})\b", r"\1-\2", t)
    return t.replace("a.m.", "am").replace("p.m.", "pm")


@dataclass(frozen=True)
class LkwResult:
    iso: str | None          # ISO-8601 UTC ("...Z") or None
    wake_up: bool            # phrase describes a wake-up stroke
    kind: str                # "iso" | "clock" | "relative" | "now" | "wake_up" | "vague" | "empty"


def parse_now(now_iso: str | None) -> datetime:
    """Client clock as aware UTC datetime. Naive timestamps are taken as UTC (API contract)."""
    if not now_iso:
        return datetime.now(timezone.utc)
    dt = datetime.fromisoformat(now_iso.strip().replace("z", "Z"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def to_iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------------------------------------- durations
def duration_minutes(text: str) -> float | None:
    """Total minutes of an English duration expression in `text`, or None if there is none."""
    t = _prep(text)
    hours = 0.0
    minutes = 0.0
    found = False

    def take(pattern: str, mins: float) -> None:
        nonlocal t, minutes, found
        if re.search(pattern, t):
            minutes += mins
            found = True
            t = re.sub(pattern, " ", t, count=1)

    take(r"\bthree[- ]quarters? of an hour\b", 45)
    take(r"\b(?:a )?quarter (?:of an )?hour\b", 15)
    take(r"\b(?:an |one )?hour and a half\b", 90)
    take(r"\b(?:a )?half (?:an )?hour\b", 30)
    m = re.search(rf"\b{_NUM} and a half (?:hours?|hrs?)\b", t)
    if m and english_number(m.group(1)) is not None:
        hours += english_number(m.group(1)) + 0.5; found = True
        t = t.replace(m.group(0), " ")
    m = re.search(rf"\b{_NUM} (?:of )?(?:hours?|hrs?|h)\b", t)
    if m and english_number(m.group(1)) is not None:
        hours += english_number(m.group(1)); found = True
    m = re.search(rf"\b{_NUM} ?(?:minutes?|mins?)\b", t)
    if m and english_number(m.group(1)) is not None:
        minutes += english_number(m.group(1)); found = True
    if not found and re.search(r"\b(a few|few|a couple of|couple of) (minutes|mins)\b", t):
        minutes += 5; found = True
    return hours * 60 + minutes if found else None


# ---------------------------------------------------------------------------------------------- clock times
def _hour_of(token: str | None) -> int | None:
    if not token or token in ("a", "an", "couple"):
        return None
    n = english_number(token)
    return int(n) if n is not None and n == int(n) and 0 <= n <= 24 else None


def _ampm(h: int, suffix: str) -> int:
    h = h % 12
    return h + 12 if suffix == "pm" else h


def _clock(text: str) -> tuple[int, int, bool] | None:
    """(hour, minute, unambiguous_24h) from an English clock expression, or None."""
    t = _prep(text)

    m = re.search(r"\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b", t)
    if m and int(m.group(1)) <= 24 and int(m.group(2)) < 60:
        h, mi = int(m.group(1)), int(m.group(2))
        if m.group(3) and 1 <= h <= 12:
            return _ampm(h, m.group(3)), mi, True
        h %= 24
        return h, mi, h > 12 or h == 0 or m.group(1).startswith("0")
    m = re.search(rf"\b{_NUM}\s*(am|pm)\b", t)
    if m and _hour_of(m.group(1)) is not None and 1 <= _hour_of(m.group(1)) <= 12:
        return _ampm(_hour_of(m.group(1)), m.group(2)), 0, True
    if re.search(r"\bmidnight\b", t):
        return 0, 0, True
    if re.search(r"\b(noon|midday)\b", t):
        return 12, 0, True
    m = re.search(rf"\bhalf (?:past|after) {_NUM}\b", t)
    if m and _hour_of(m.group(1)) is not None:
        return _hour_of(m.group(1)) % 24, 30, False
    m = re.search(rf"\b(?:a )?quarter (?:past|after) {_NUM}\b", t)
    if m and _hour_of(m.group(1)) is not None:
        return _hour_of(m.group(1)) % 24, 15, False
    m = re.search(rf"\b(?:a )?quarter (?:to|before|of) {_NUM}\b", t)
    if m and _hour_of(m.group(1)):
        return (_hour_of(m.group(1)) - 1) % 24, 45, False
    m = re.search(rf"\b{_NUM} (?:minutes )?(past|after|to|before) {_NUM}\b(?! (?:hours?|minutes?)\b)", t)
    if m and m.group(1) in ("five", "ten", "twenty", "twenty-five", "5", "10", "20", "25") and _hour_of(m.group(3)):
        mins = int(english_number(m.group(1)))
        h = _hour_of(m.group(3))
        if m.group(2) in ("past", "after"):
            return h % 24, mins, False
        return (h - 1) % 24, 60 - mins, False
    m = re.search(rf"\bhalf {_NUM}\b(?! (?:hours?|minutes?)\b)", t)  # British "half two" = 02:30
    if m and _hour_of(m.group(1)) is not None:
        return _hour_of(m.group(1)) % 24, 30, False
    m = re.search(rf"\b{_NUM} o'?clock\b", t)
    if m and _hour_of(m.group(1)) is not None:
        h = _hour_of(m.group(1)) % 24
        return h, 0, h > 12 or h == 0
    # "since this morning at 7": the first "since <word>" is not a number, so scan all candidates.
    for m in re.finditer(rf"\b(?:at|around|about|since|from|by|after|before|till|until)\s+(?:about |around )?"
                         rf"{_NUM}(?:\s+(thirty|fifteen|forty-five|\d{{2}}))?\b(?!\s*(?:and a half\s+)?{_DURATION_UNIT})", t):
        h = _hour_of(m.group(1))
        if h is not None:
            mi = int(english_number(m.group(2))) if m.group(2) else 0
            if mi >= 60:
                continue
            h %= 24
            return h, mi, h > 12 or h == 0
    return None


def _day_offset(t: str, hour: int) -> int | None:
    if "day before yesterday" in t:
        return -2
    if "yesterday" in t:
        return -1
    if "last night" in t:
        return -1 if hour >= 12 else 0   # "last night at 2 am" is early today
    if re.search(r"\b(today|this (morning|afternoon|evening)|tonight)\b", t):
        return 0
    return None


def _hour_candidates(h: int, unambiguous: bool, t: str) -> list[int]:
    if unambiguous:
        return [h]
    if re.search(r"evening|afternoon|tonight|\blate\b|dinner|supper", t):
        return [h + 12 if h < 12 else h]
    if re.search(r"night|\bbed\b|\bsleep\b", t):
        return [h + 12 if 6 <= h < 12 else h % 12 if h == 12 else h]
    if re.search(r"lunch|midday|noon", t):
        return [h + 12 if 1 <= h <= 5 else h]
    if re.search(r"morning|breakfast|\bearly\b", t):
        return [h % 12]
    return [h % 12, h % 12 + 12]


def _resolve_clock(h: int, mi: int, unambiguous: bool, t: str, now: datetime) -> datetime | None:
    local_now = now.astimezone(BERLIN)
    hours = _hour_candidates(h, unambiguous, t)
    offset = _day_offset(t, hours[0])
    days = [offset] if offset is not None else [0, -1]
    candidates = []
    for d in days:
        day = (local_now + timedelta(days=d)).date()
        for hh in hours:
            dt = datetime(day.year, day.month, day.day, hh % 24, mi, tzinfo=BERLIN).astimezone(timezone.utc)
            if dt <= now + FUTURE_TOLERANCE:
                candidates.append(dt)
    if not candidates:
        return None
    return min(max(candidates), now)


_WAKE_RE = re.compile(r"\bwoke\b|\bwaking\b|\bwakes up\b|\bwoken\b|\bawoke|\bwake[- ]?up\b|\bgot up\b|"
                      r"found (him|her|them) in bed|in bed like (that|this)")
_BED_RE = re.compile(r"\bto bed\b|\bwent to sleep\b|\bfell asleep\b|\blay down\b|\blaid down\b|\bturned in\b")
_NOW_RE = re.compile(r"\b(just now|right now|a moment ago|moments ago|seconds ago|just happened|just this minute)\b")


def resolve_lkw(phrase: str | None, now_iso: str | None = None) -> LkwResult:
    """Resolve an LKW phrase. Never raises on odd input; unparseable -> iso None."""
    if not phrase or not phrase.strip():
        return LkwResult(None, False, "empty")
    now = parse_now(now_iso)
    raw = phrase.strip()
    try:  # already ISO (some models do that)
        dt = datetime.fromisoformat(raw.replace("z", "Z"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BERLIN)
        return LkwResult(to_iso_utc(min(dt.astimezone(timezone.utc), now)), False, "iso")
    except ValueError:
        pass

    t = _prep(raw)
    wake = bool(_WAKE_RE.search(t))
    if wake:
        # Wake-up stroke: only a stated bedtime is a usable LKW. Resolve on that clause alone so that
        # "went to bed at 10 pm, woke up like this this morning" is not pulled to "today".
        bed_clause = next((c for c in re.split(r"[,;]|\band\b|\bbut\b|\bthen\b", t) if _BED_RE.search(c)), None)
        if bed_clause is None or _clock(bed_clause) is None:
            return LkwResult(None, True, "wake_up")
        t = bed_clause
    clock = _clock(t)
    if clock:
        dt = _resolve_clock(*clock, t, now)
        return LkwResult(to_iso_utc(dt) if dt else None, wake, "clock" if dt else "vague")
    minutes = duration_minutes(t)
    if minutes is not None:
        return LkwResult(to_iso_utc(now - timedelta(minutes=minutes)), wake, "relative")
    if _NOW_RE.search(t):
        return LkwResult(to_iso_utc(now), wake, "now")
    return LkwResult(None, wake, "vague")


def normalize_lkw(phrase: str | None, now_iso: str | None = None) -> str | None:
    """ISO-8601 UTC string for the LKW phrase, or None if unknown / wake-up / too vague."""
    return resolve_lkw(phrase, now_iso).iso
