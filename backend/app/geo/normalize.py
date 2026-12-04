"""Text normalisation for fuzzy address matching (umlauts, ß, street suffixes, English STT filler words)."""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

_UMLAUT_FOLD = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})
_UMLAUT_LOOSE = str.maketrans({"ä": "a", "ö": "o", "ü": "u", "ß": "ss"})

# Glued German street suffixes; stripped for comparison so "Katharina" ~ "Katharinenstraße".
STREET_SUFFIX_RE = re.compile(r"(strasse|street|str|weg|platz|allee|ring|gasse|damm|chaussee|ufer|markt|steig)$")
STREET_WORDS = {"strasse", "str", "street", "weg", "platz", "allee", "ring", "gasse", "damm", "chaussee", "ufer",
                "markt", "steig", "road", "way", "square", "place", "lane", "avenue"}
# Filler words from English speech ("the location of the emergency is ...") and German address prepositions.
STOPWORDS = {"the", "a", "an", "of", "is", "in", "at", "on", "to", "and", "location", "emergency", "address", "we",
             "are", "were", "live", "lives", "living", "my", "our", "his", "her", "near", "number", "nr", "no",
             "am", "an", "der", "die", "das", "dem", "den", "im", "zum", "zur", "auf", "bei", "von", "und",
             "germany", "deutschland", "sachsen", "anhalt"}


def _base(s: str, table: dict) -> str:
    s = unicodedata.normalize("NFC", s).lower().translate(table)
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))  # é -> e
    s = re.sub(r"\bstr\b\.?", "strasse", s)
    s = re.sub(r"(?<=[a-z])str\b\.?", "strasse", s)          # Hauptstr. -> hauptstrasse
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


def fold(s: str) -> str:
    """'Köthen (Anhalt)' -> 'koethen anhalt', 'Hauptstr. 3' -> 'hauptstrasse 3'. ä->ae, ö->oe, ü->ue, ß->ss."""
    return _base(s, _UMLAUT_FOLD)


def fold_loose(s: str) -> str:
    """Like fold() but umlauts lose their dots (English STT often drops them): 'Köthen' -> 'kothen'."""
    return _base(s, _UMLAUT_LOOSE)


def content_tokens(s: str) -> list[str]:
    """Folded tokens without filler words and house numbers."""
    return [t for t in fold(s).split() if t not in STOPWORDS and not t[0].isdigit() and len(t) > 1]


def house_number(s: str) -> str | None:
    m = re.search(r"\b(\d{1,4})\s?([a-z])?\b", fold(s))
    return (m.group(1) + (m.group(2) or "")) if m else None


def ratio(a: str, b: str) -> float:
    return SequenceMatcher(None, a, b).ratio()


def _variants(tok: str) -> set[str]:
    v = {tok}
    stripped = STREET_SUFFIX_RE.sub("", tok)
    if len(stripped) >= 3:
        v.add(stripped)
    return v


def token_similarity(query: str, label: str) -> float:
    """Mean over the query's content tokens of the best fuzzy match among the label's tokens (0..1)."""
    q = [t for t in content_tokens(query) if t not in STREET_WORDS] or content_tokens(query)  # "Markt" alone
    lab = [v for t in fold(label).split() for v in _variants(t)]
    if not q or not lab:
        return 0.0
    total = 0.0
    for t in q:
        tv = _variants(t)
        total += max(ratio(a, b) for a in tv for b in lab)
    return total / len(q)
