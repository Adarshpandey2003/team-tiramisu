"""Offline MockProvider: deterministic, keyword-based English extraction + recorded fixtures.

Used for unit tests, offline frontend development and as the demo safety net when the real model is down.
1. If the transcript exactly matches a fixture in `tests/fixtures/extractions/*.json`, that fixture is returned.
2. Otherwise simple English keyword rules fill the fields (sentence-level, with basic negation and
   "question -> yes/no answer" handling). Good enough to keep the demo flowing; not a clinical tool.
"""
from __future__ import annotations

import json
import re
import time
from functools import lru_cache
from pathlib import Path

from pydantic import ValidationError

from app.llm.base import LLMOutputError, T, health_dict
from app.triage.lkw import english_number
from app.triage.schema import StrokeSigns, TriageExtraction

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "tests" / "fixtures"

# Towns in Saxony-Anhalt (+ border towns). Longest first so "Halle (Saale)" wins over "Halle".
TOWNS = sorted({
    "Magdeburg", "Halle (Saale)", "Halle", "Dessau-Roßlau", "Dessau", "Lutherstadt Wittenberg", "Wittenberg",
    "Salzwedel", "Gardelegen", "Wernigerode", "Stendal", "Halberstadt", "Quedlinburg", "Bernburg", "Naumburg",
    "Merseburg", "Weißenfels", "Sangerhausen", "Zeitz", "Köthen", "Bitterfeld-Wolfen", "Bitterfeld", "Wolfen",
    "Burg", "Genthin", "Haldensleben", "Schönebeck", "Aschersleben", "Staßfurt", "Oschersleben", "Wanzleben",
    "Osterburg", "Tangermünde", "Havelberg", "Klötze", "Arendsee", "Kalbe", "Seehausen", "Lutherstadt Eisleben",
    "Eisleben", "Hettstedt", "Blankenburg", "Thale", "Ilsenburg", "Osterwieck", "Zerbst", "Gräfenhainichen",
    "Jessen", "Querfurt", "Hohenmölsen", "Bad Dürrenberg", "Leuna", "Wolmirstedt", "Barleben", "Oebisfelde",
    "Diesdorf", "Beetzendorf", "Bismark", "Möckern", "Coswig", "Elbingerode", "Hasselfelde", "Harzgerode",
    "Ballenstedt", "Egeln", "Calbe", "Könnern", "Wettin", "Landsberg", "Sandersdorf", "Oranienbaum", "Wörlitz",
    "Kemberg", "Freyburg", "Nebra", "Allstedt", "Kelbra", "Stolberg", "Mansfeld", "Schierke", "Uelzen", "Leipzig",
    "Tangerhütte", "Bad Kösen", "Domersleben", "Kusey", "Dähre", "Apenburg", "Mieste", "Roßlau", "Annaburg",
    "Kroppenstedt", "Wegeleben", "Benneckenstein",
}, key=len, reverse=True)

# English speech-to-text often drops umlauts: accept "Köthen", "Koethen" and "Kothen".
_UMLAUT_ALTS = {"ä": "(?:ä|ae|a)", "ö": "(?:ö|oe|o)", "ü": "(?:ü|ue|u)", "ß": "(?:ß|ss)"}


def _town_pattern(town: str) -> re.Pattern[str]:
    body = "".join(_UMLAUT_ALTS.get(c, re.escape(c)) for c in town)
    return re.compile(rf"(?<![\wäöüß]){body}(?![\wäöüß])")


_TOWN_PATTERNS = [(t, _town_pattern(t)) for t in TOWNS]

# Street names stay German (real addresses); the call around them is English.
_STREET_NAME = (r"(?:(?:Am|An der|An den|Auf dem|Im|In der|Zum|Zur)\s+[A-ZÄÖÜ][\wäöüß\-]+|"
                r"[A-ZÄÖÜ][\wäöüß\-]*(?:straße|strasse|str\.|weg|platz|allee|ring|gasse|damm|chaussee|ufer|markt|"
                r"steig|hof)|"
                r"[A-ZÄÖÜ][\wäöüß\-]*-(?:Straße|Strasse|Weg|Platz|Allee|Ring|Gasse|Damm)|"  # "Ludwig-Wucherer-Strasse"
                r"[A-ZÄÖÜ][\wäöüß\-]*(?:e|er|es)\s+(?:Straße|Strasse|Str\.|Weg|Allee|Gasse|Chaussee|Ring))")  # "Breite Strasse"
_STREET_RE = re.compile(rf"\b({_STREET_NAME})\s+(\d{{1,4}}\s?[a-zA-Z]?)\b(?![:.]\d)")
_STREET_NUM_FIRST_RE = re.compile(rf"\b(\d{{1,4}}[a-zA-Z]?)\s+({_STREET_NAME})\b")


class _Sign:
    """Sentence classifier for one stroke sign: denial -> False, abnormal -> True, explicitly normal -> False."""

    def __init__(self, topic: str, abnormal: str, normal: str = r"$^", denial: str = r"$^") -> None:
        self.topic = re.compile(topic)
        self.abnormal = re.compile(abnormal)
        self.normal = re.compile(normal)
        self.denial = re.compile(denial)

    def classify(self, s: str) -> bool | None:
        if not self.topic.search(s):
            return None
        if self.denial.search(s):
            return False
        if self.abnormal.search(s):
            return True
        if self.normal.search(s):
            return False
        return None

    def question_polarity(self, s: str) -> bool | None:
        """For a dispatcher question: True if 'yes' means abnormal, False if 'yes' means normal."""
        if not self.topic.search(s):
            return None
        if self.normal.search(s):
            return False
        if self.abnormal.search(s):
            return True
        return None


_CANT = r"(?:can'?t|cannot|can not|couldn'?t|could not|unable to|won'?t|isn'?t able to|is not able to)"
_NOT = r"(?:not|isn'?t|aren'?t|wasn'?t|no longer)"
_NORMAL = r"\b(?:completely |totally |perfectly |quite )?(?:normal(?:ly)?|fine|okay|ok|alright|all right)\b"
SIGNS: dict[str, _Sign] = {
    "face": _Sign(
        topic=r"\bface\b|\bmouth\b|\bsmil|\bcheek|\blips?\b",
        abnormal=r"droop|hang|sag|crooked|lopsided|twisted|uneven|drawn|numb|paraly|"
                 rf"{_CANT} smile|one side|down on (?:the |one )?(?:left|right|side)",
        normal=r"symmetric|\beven\b|straight|both sides|" + _NORMAL,
        denial=rf"{_NOT} (?:\w+ )?(?:droop|hang|sag|crooked|lopsided|twisted)|no droop|nothing (?:is )?droop",
    ),
    "arm": _Sign(
        topic=r"\barms?\b|\bhands?\b",
        abnormal=r"weak|limp|paraly|numb|heavy|tingl|drift|drop|fall|fell|hanging|hangs|no strength|no power|"
                 rf"{_CANT} (?:\w+ )?(?:lift|raise|move|hold|use)|barely (?:lift|raise|move)",
        normal=r"\b(?:can|could)\b (?:\w+ ){0,3}(?:lift|raise|move|hold)|both arms (?:are )?(?:up|fine|normal)|"
               + _NORMAL,
        denial=rf"{_NOT} (?:\w+ )?(?:weak|numb|limp|paraly)|no weakness",
    ),
    "leg": _Sign(
        topic=r"\blegs?\b|\bfoot\b|\bfeet\b",
        abnormal=r"weak|gave way|giving way|buckl|collaps|paraly|numb|limp|drag|"
                 rf"{_CANT} (?:\w+ )?(?:stand|walk|move)",
        normal=r"\b(?:can|could)\b (?:\w+ ){0,3}(?:walk|stand)|" + _NORMAL,
        denial=rf"{_NOT} (?:\w+ )?(?:weak|numb|limp|paraly)",
    ),
    "speech": _Sign(
        topic=r"speak|speech|talk|\bwords?\b|slur|\bsay|understand|mumbl|babbl|garbl|nonsense|gibberish|sentence",
        abnormal=r"slur|garbl|mumbl|babbl|jumbl|nonsense|gibberish|strange|weird|funny|\bodd\b|confus|"
                 rf"{_CANT} (?:\w+ )?(?:speak|talk|get (?:a|the|any) words?|find (?:the )?(?:right )?words|say)|"
                 r"(?:searching|looking) for words|wrong words|no words|hard to understand|"
                 r"not making sense|isn'?t making sense|doesn'?t make sense|"
                 r"(?:doesn'?t|does not|won'?t) (?:speak|talk|say)|not (?:speaking|talking)",
        normal=r"(?:speak|speaks|speaking|talk|talks|talking|speech)\b.{0,20}(?:" + _NORMAL[2:-2]
               + r"|clear|clearly)|" + rf"\b(?:can|could)\b (?:speak|talk|say)",
        denial=r"(?:not|no|isn'?t) slurr",
    ),
    "gaze": _Sign(
        topic=r"\beyes?\b|\blook|\bstar|\bgaz|\bhead\b",
        abnormal=r"only (?:\w+ ){0,2}(?:to(?:wards)? )?the (?:left|right)|only (?:looks?|looking|staring) (?:to(?:wards)? )?"
                 r"(?:the )?(?:left|right)|turned to (?:the |one )?(?:left|right|side)|to one side|"
                 r"keeps? (?:looking|staring) (?:to(?:wards)? )?(?:the )?(?:left|right)|fixed to the (?:left|right)",
    ),
    "vision": _Sign(
        topic=r"\bsee\b|\bseeing\b|\bsight\b|\bvision\b|\bdouble\b|\bblind|\beyes?\b",
        abnormal=r"double|blur|flicker|" + rf"{_CANT} see|lost (?:his |her |my )?(?:sight|vision)|blind|"
                 r"vision (?:loss|problem)",
        normal=r"(?:sees|seeing|vision)\b (?:\w+ ){0,2}(?:normal|fine)",
    ),
    "neglect": _Sign(
        topic=r"\bside\b|\barm\b|\bhand\b|\bleg\b",
        abnormal=r"ignor|(?:doesn'?t|does not|didn'?t) (?:even |seem to )?notice|not aware of|"
                 r"as if (?:it|his \w+|her \w+) (?:wasn'?t|weren'?t|isn'?t|is not|was not) (?:even )?there",
    ),
}

_ANTICOAG = (r"blood[- ]?thinn|anticoagul|warfarin|coumadin|marcumar|phenprocoumon|falithrom|eliquis|apixaban|"
             r"xarelto|rivaroxaban|pradaxa|dabigatran|lixiana|edoxaban|savaysa|heparin|clexane|enoxaparin|"
             r"thin(?:s|ning)? the blood")
_NEGWORD = r"(?:no|not|none|never|doesn'?t|don'?t|isn'?t|aren'?t|nothing)"
_ANTICOAG_DENIAL = re.compile(rf"\b{_NEGWORD}\b.{{0,30}}(?:{_ANTICOAG})|(?:{_ANTICOAG}).{{0,20}}\b(?:no|not|none)\b|"
                              r"no (?:medication|medicine|tablets|pills)|(?:doesn'?t|does not|don'?t) take any|"
                              r"takes? nothing|nothing like that")
_ANTICOAG_TOPIC = re.compile(_ANTICOAG + r"|medication|medicine|tablets|pills")

_MIMICS = {
    "hypoglycaemia": r"diabet|sugar|insulin|\bhypo\b|hypoglyc",
    "seizure": r"seizure|\b(?:a|had|having|another) fits?\b|convuls|epilep|jerking|"
               r"bit (?:his|her|my) tongue|bitten (?:his|her|my) tongue",
    "migraine": r"migraine",
    "intoxication": r"(?<!like )(?<!as if )\bdrunk\b|alcohol|been drinking|\bbeers?\b|vodka|\bdrugs\b|intoxicat",
    "head_trauma": r"\b(?:fell|fall|fallen|tripped|slipped)\b.{0,40}\bhead\b|\bhead\b.{0,30}\b(?:hit|bang|struck|bump)|"
                   r"(?:hit|banged|struck|bumped) (?:his|her|my) head",
    "syncope": r"faint|passed out|blacked out|unconscious for|out cold",
}
_NEG = re.compile(r"\b(?:no|not|never|doesn'?t|didn'?t|isn'?t|wasn'?t|hasn'?t|haven'?t|nothing)\b")

_WAKE = re.compile(r"\b(?:woke|wakes|waking) up\b|\bwoke\b|\bon waking\b|found (?:him|her|them) in bed|"
                   r"in bed like (?:that|this)")
_BED = re.compile(r"(?:went|gone|go|goes|got) to bed (?:\w+ )?(?:at|around|about) (?:about |around )?[\w:.]+(?: ?[ap]m| o'?clock)?"
                  r"(?: last night| yesterday(?: evening)?)?|"
                  r"(?:at|around|about) [\w:.]+(?: ?[ap]m| o'?clock)?(?: \w+)? (?:went|gone) to bed|"
                  r"(?:went|gone) to (?:bed|sleep) (?:yesterday|last night)(?: evening)? (?:at|around) [\w:.]+(?: ?[ap]m)?")
_WORDNUM = (r"(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|"
            r"twenty|thirty|forty|fifty|sixty|twenty-five|forty-five|a couple of|a few|couple of|few)")
_HOURWORD = r"(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)"
_DAYPART = (r"(?:(?:yesterday|today|last night|this morning|this afternoon|this evening|tonight)"
            r"(?: (?:morning|afternoon|evening|night))?\s+)?")
_DUR = (rf"(?:an hour and a half|(?:a )?half (?:an )?hour|three quarters of an hour|(?:a )?quarter of an hour|"
        rf"{_WORDNUM} (?:and a half )?(?:hours?|minutes?|mins?)(?: and {_WORDNUM} (?:minutes?|mins?))?)")
_LKW_PATTERNS = [
    re.compile(_DAYPART + rf"(?:at|around|about|since|from)\s+(?:about |around )?"
               rf"(?:\d{{1,2}}(?::\d{{2}})?\s*(?:am|pm|a\.m\.|p\.m\.|o'?clock)|{_HOURWORD}\s*(?:am|pm|o'?clock))"),
    re.compile(_DAYPART + r"(?:at|around|about|since|from)\s+(?:about |around )?\d{1,2}[:.]\d{2}"),
    re.compile(_DAYPART + rf"(?:at|around|about|since|from)\s+(?:about |around )?"
               rf"(?:half past|(?:a )?quarter past|(?:a )?quarter to|half)\s+{_HOURWORD}\b"),
    re.compile(_DAYPART + rf"(?:at|around|about|since)\s+(?:about |around )?{_HOURWORD}\b"
               r"(?!\s*(?:hours?|minutes?|mins?|years?|and a half)\b)(?: (?:this|last|in the) \w+)?"),
    re.compile(r"\b\d{1,2}:\d{2}(?:\s*(?:am|pm))?"),
    re.compile(rf"\b(?:for|since)\s+(?:about |around |roughly |maybe |almost |nearly |over |just |only )?{_DUR}"),
    re.compile(rf"\b(?:about |around |roughly |maybe |almost |nearly |just |only )?{_DUR}\s+ago\b"),
    re.compile(r"\b(?:just now|a moment ago|moments ago|seconds ago)\b"),
]
_WITNESSED = re.compile(r"(?:right )?in front of (?:me|us|my eyes)|\b(?:i|we) (?:saw|watched|witnessed|noticed) (?:it|him|her|this|that)"
                        r"|\bi saw it\b|(?:i|we) (?:was|were) (?:sitting |standing )?(?:right )?(?:next to|beside|with|there)"
                        r"|in the middle of (?:a |the |our )?(?:sentence|conversation)"
                        r"|(?:over|during|at) (?:breakfast|lunch|dinner|coffee|supper)|while (?:we|he|she|they|i) (?:was|were)"
                        r"|\bsuddenly\b|all of a sudden|out of nowhere")
_FOUND = re.compile(r"\bfound (?:him|her|them|mr|mrs|ms|my)\b|lying on the floor|on the floor when")


def _sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+|\n+|\s+[—–]\s+|\s+-\s+", text)
    out = []
    for p in parts:
        p = re.sub(r"^\s*[A-Za-z][A-Za-z ]{0,19}:\s+", "", p).strip()  # drop speaker labels ("Dispatcher:", "Caller:")
        if p:
            out.append(p)
    return out


def _answer_after(sents: list[str], i: int) -> bool | None:
    if i + 1 >= len(sents):
        return None
    nxt = sents[i + 1].lower()
    if re.match(r"(?:yes|yeah|yep|yup|correct|right|exactly|definitely|i think so|(?:he|she|it) (?:does|is|did))\b", nxt):
        return True
    if re.match(r"(?:no|nope|nah|not|none|neither|nothing|(?:only|just) aspirin|(?:he|she|it) (?:doesn'?t|isn'?t|didn'?t))\b", nxt):
        return False
    return None


_PERSON = (r"(?:husband|wife|father|dad|mother|mum|mom|grandpa|grandma|granddad|grandfather|grandmother|son|daughter|"
           r"brother|sister|uncle|aunt|neighbou?r|friend(?: of mine)?|colleague|partner|patient|father-in-law|"
           r"mother-in-law)")
_NOT_AGE = r"(?!\s*(?:[:.]\d|am\b|pm\b|o'?clock|minutes|mins|hours|kilos?|kg|times|percent))"


def _age(sents: list[str]) -> int | None:
    """Age in years from lower-cased sentences: '78 years old', 'my husband, 74,', "she's 78", "I'm 28", or a bare
    number answering 'How old ...?'."""
    statements = " ".join(s for s in sents if not s.endswith("?"))
    for m in re.finditer(r"\b(\d{1,3}|[a-z]+(?:-[a-z]+)?)[\s-]+years?[\s-]+old\b", statements):
        n = english_number(m.group(1))
        if n is not None and 0 < n < 120:
            return int(n)
    for pat in (_PERSON + r",?\s+(?:who is\s+|is\s+|aged\s+)?(\d{1,3})\b" + _NOT_AGE,
                r"\b(?:he|she|patient)(?:'s| is)\s+(\d{2,3})\b" + _NOT_AGE,
                r"\b(?:i'?m|i am)\s+(\d{2})\b" + _NOT_AGE,
                r"\baged\s+(\d{1,3})\b"):
        m = re.search(pat, statements)
        if m and 0 < int(m.group(1)) < 120:
            return int(m.group(1))
    for i, s in enumerate(sents[:-1]):
        if s.endswith("?") and re.search(r"how old|\bage\b", s):
            m = re.match(r"\s*(?:\w+,?\s+)?(\d{1,3})\b" + _NOT_AGE, sents[i + 1])
            if m and 0 < int(m.group(1)) < 120:
                return int(m.group(1))
    return None


def _location(text: str) -> str | None:
    street = None
    m = _STREET_RE.search(text)
    if m:
        street = f"{m.group(1)} {m.group(2)}".strip()
    else:
        m = _STREET_NUM_FIRST_RE.search(text)
        if m:
            street = f"{m.group(2)} {m.group(1)}".strip()
    # earliest mentioned town wins ("B71 just past Klötze towards Salzwedel" -> Klötze); longest name on ties
    hits = [(m.start(), -len(t), t) for t, pat in _TOWN_PATTERNS for m in [pat.search(text)] if m]
    town = min(hits)[2] if hits else None
    if street and town:
        return f"{street}, {town}"
    return street or town


_SUFFIX = r"(?:street|strasse|str\.?)(?=[\s,]|$)"   # English / ASCII spellings; "straße" is already right
_GERMAN_SUFFIX: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"-" + _SUFFIX, re.IGNORECASE), "-Straße"),                          # Ludwig-Wucherer-Strasse
    (re.compile(r"\b([A-ZÄÖÜ][a-zäöüß]*(?:e|er|es))\s+" + _SUFFIX, re.IGNORECASE), r"\1 Straße"),  # Breite Strasse
    (re.compile(r"\b([A-ZÄÖÜ][a-zäöüß]+)\s+" + _SUFFIX, re.IGNORECASE), r"\1straße"),  # Katharina street
    (re.compile(r"(?<=[a-zäöüß])" + _SUFFIX, re.IGNORECASE), "straße"),              # Burgstrasse, Hauptstr.
]


def location_query(location_text: str | None) -> str | None:
    """Offline stand-in for the LLM's address normalisation: German street suffix spelling only (no guessing)."""
    if not location_text:
        return None
    q = location_text
    for pat, repl in _GERMAN_SUFFIX:
        q = pat.sub(repl, q)
    return " ".join(q.split())


def _lkw_phrase(sents: list[str]) -> str | None:
    text = " ".join(s for s in sents if not s.endswith("?")).lower()
    bed = _BED.search(text)
    if bed:
        return bed.group(0)
    wake = _WAKE.search(text)
    if wake:
        m = re.search(r"(?:when (?:he|she|they) |this morning )?" + re.escape(wake.group(0)) + r"(?: this morning)?", text)
        return (m.group(0) if m else wake.group(0)).strip()
    for pat in _LKW_PATTERNS:
        m = pat.search(text)
        if m:
            return m.group(0).strip()
    return None


def keyword_extract(transcript: str) -> TriageExtraction:
    """Deterministic best-effort extraction from an English call transcript."""
    sents = _sentences(transcript)
    lows = [s.lower().replace("’", "'") for s in sents]

    signs: dict[str, bool | None] = {}
    for name, rule in SIGNS.items():
        stated: bool | None = None      # explicit statement by the caller wins ...
        inferred: bool | None = None    # ... over a bare yes/no answer to a dispatcher question
        for i, s in enumerate(lows):
            if s.endswith("?"):
                pol = rule.question_polarity(s)
                ans = _answer_after(lows, i)
                if pol is not None and ans is not None:
                    inferred = ans if pol else not ans
                continue
            v = rule.classify(s)
            if v is not None:
                stated = v if stated is None else (stated or v)
        signs[name] = stated if stated is not None else inferred

    anticoag: bool | None = None
    for i, s in enumerate(lows):
        if not _ANTICOAG_TOPIC.search(s):
            continue
        if s.endswith("?"):
            ans = _answer_after(lows, i)
            if ans is not None and re.search(_ANTICOAG, s):
                anticoag = ans
            elif ans is False:
                anticoag = False if anticoag is None else anticoag
            continue
        if _ANTICOAG_DENIAL.search(s):
            anticoag = False if anticoag is None else anticoag
        elif re.search(_ANTICOAG, s):
            anticoag = True

    hints = []
    statements = [s for s in lows if not s.endswith("?")]
    for tag, pat in _MIMICS.items():
        if any(m and not _NEG.search(s[max(0, m.start() - 25):m.start()])
               for s in statements for m in [re.search(pat, s)]):
            hints.append(tag)

    lkw = _lkw_phrase(lows)
    full = " ".join(statements)
    wake_up: bool | None = True if _WAKE.search(full) else None
    witnessed: bool | None = None
    if wake_up or _FOUND.search(full):
        witnessed = False
    elif _WITNESSED.search(full):
        witnessed = True
        wake_up = False

    return TriageExtraction(
        stroke_signs=StrokeSigns(**signs),
        last_known_well=lkw,
        onset_witnessed=witnessed,
        wake_up_stroke=wake_up,
        age=_age(lows),
        anticoagulants=anticoag,
        stroke_mimic_hints=hints,
        location_text=(loc := _location(transcript)),
        location_query=location_query(loc),
        suggested_next_question=None,
    )


def _norm(text: str) -> str:
    return " ".join(text.split())


@lru_cache(maxsize=1)
def _extraction_fixtures() -> dict[str, dict]:
    out: dict[str, dict] = {}
    folder = FIXTURES_DIR / "extractions"
    if folder.is_dir():
        for f in sorted(folder.glob("*.json")):
            data = json.loads(f.read_text(encoding="utf-8"))
            out[_norm(data["transcript"])] = data["extraction"]
    return out


_TRANSCRIPT_RE = re.compile(r'"""\s*\n(.*?)\n\s*"""', re.DOTALL)


def transcript_from_user_message(user: str) -> str:
    """The extract prompt wraps the transcript in triple quotes; fall back to the whole message."""
    m = _TRANSCRIPT_RE.search(user)
    return m.group(1) if m else user


class MockProvider:
    name = "mock"
    model = "keyword-extractor-v1"
    is_local = True

    def __init__(self) -> None:
        self.last_attempts = 0
        self.last_latency_ms = 0

    async def complete_json(self, system: str, user: str, schema: type[T]) -> T:
        t0 = time.perf_counter()
        try:
            if schema is TriageExtraction:
                transcript = transcript_from_user_message(user)
                fixture = _extraction_fixtures().get(_norm(transcript))
                result = (TriageExtraction.model_validate(fixture) if fixture is not None
                          else keyword_extract(transcript))
            else:
                path = FIXTURES_DIR / f"{schema.__name__}.json"
                data = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
                result = schema.model_validate(data)
        except ValidationError as e:
            raise LLMOutputError(f"mock: no valid fixture for {schema.__name__}") from e
        self.last_attempts = 1
        self.last_latency_ms = int((time.perf_counter() - t0) * 1000)
        return result  # type: ignore[return-value]

    async def health(self, probe: bool = False) -> dict:
        return health_dict(self, True, 0)
