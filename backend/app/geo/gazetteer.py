"""Offline gazetteer: Saxony-Anhalt settlements from data/places_st.json (built by scripts/build_gazetteer.py).

Fuzzy matching tolerates English speech-to-text spellings: dropped umlauts ("Kothen"), ae/oe/ue ("Koethen"),
small typos ("Magdeburgh", "Salzwedl"). Precision is always 'town' (settlement centre).
"""
from __future__ import annotations

import difflib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from app.geo.normalize import STOPWORDS, STREET_WORDS, fold, fold_loose, ratio
from app.settings import DATA_DIR

PLACES_FILE = DATA_DIR / "places_st.json"
_KIND_RANK = {"city": 0, "town": 1, "village": 2, "suburb": 3}
FUZZY_CUTOFF = 0.82
# Official municipality names that OSM place nodes don't carry.
ALIASES = {"Dessau-Roßlau": "Dessau", "Lutherstadt Eisleben": "Eisleben"}
MIN_FUZZY_LEN = 5          # short tokens ("Burg", "Thale") must match exactly, otherwise everything matches


@dataclass(frozen=True)
class Place:
    name: str
    lat: float
    lng: float
    kind: str          # city | town | village | suburb
    pop: int
    parent: str        # town a suburb belongs to ("" otherwise)

    @property
    def label(self) -> str:
        return f"{self.name}, {self.parent}" if self.parent and self.parent != self.name else self.name

    @property
    def town(self) -> str:
        """The municipality to compare online results against."""
        return self.parent or self.name

    def sort_key(self) -> tuple:
        return (_KIND_RANK.get(self.kind, 9), -self.pop, self.name)


@dataclass(frozen=True)
class TownHit:
    place: Place
    similarity: float   # 1.0 = exact (after umlaut folding)
    position: int       # token index of the match in the query (later = more likely the address town)


class Gazetteer:
    def __init__(self, places: list[Place]) -> None:
        self.places = places
        self._index: dict[str, list[Place]] = {}
        for p in places:
            short = p.name.split(" (")[0]                                   # "Halle (Saale)" -> "Halle"
            for prefix in ("Lutherstadt ", "Hansestadt "):                    # "Lutherstadt Wittenberg"
                short = short.removeprefix(prefix)
            for key in {fold(p.name), fold_loose(p.name), fold(short), fold_loose(short)}:
                self._index.setdefault(key, []).append(p)
        for v in self._index.values():
            v.sort(key=Place.sort_key)
        for alias, target in ALIASES.items():
            if fold(target) in self._index:
                self._index.setdefault(fold(alias), [p for p in self._index[fold(target)] if p.kind != "suburb"])
        self._keys = list(self._index)
        self._max_words = max((len(k.split()) for k in self._keys), default=1)

    @classmethod
    def from_file(cls, path: Path = PLACES_FILE) -> "Gazetteer":
        if not path.is_file():
            return cls([])
        data = json.loads(path.read_text(encoding="utf-8"))
        fields = data["fields"]
        return cls([Place(**dict(zip(fields, row))) for row in data["places"]])

    def __len__(self) -> int:
        return len(self.places)

    def lookup(self, name: str) -> list[Place]:
        """Exact (umlaut-folded) name lookup, best-known place first."""
        return list(self._index.get(fold(name), []) or self._index.get(fold_loose(name), []))

    def fuzzy(self, name: str, n: int = 5, cutoff: float = FUZZY_CUTOFF) -> list[tuple[Place, float]]:
        key = fold(name)
        if not key:
            return []
        if key in self._index:
            return [(p, 1.0) for p in self._index[key][:n]]
        if len(key) < MIN_FUZZY_LEN:
            return []
        out: list[tuple[Place, float]] = []
        for k in difflib.get_close_matches(key, self._keys, n=n, cutoff=cutoff):
            out.extend((p, round(ratio(key, k), 3)) for p in self._index[k])
        out.sort(key=lambda x: (-x[1], x[0].sort_key()))
        return out[:n]

    def towns_in(self, query: str) -> list[TownHit]:
        """Settlements mentioned anywhere in a free-text address ("Breiter Weg 10 Magdeburg" -> Magdeburg).
        A word directly followed by a street word ("Halberstädter Straße") is a street, not a town."""
        words = fold(query).split()
        hits: dict[Place, TownHit] = {}
        covered = 0                       # words already consumed by a multi-word match ("halle saale")
        for i in range(len(words)):
            if i < covered:
                continue
            for n in range(min(self._max_words, len(words) - i), 0, -1):
                gram = words[i:i + n]
                if gram[0] in STOPWORDS or gram[-1] in STREET_WORDS or gram[0].isdigit():
                    continue
                if i + n < len(words) and words[i + n] in STREET_WORDS:
                    continue
                text = " ".join(gram)
                if text in self._index:
                    found = [(p, 1.0) for p in self._index[text]]
                elif n == 1 and len(text) >= MIN_FUZZY_LEN:
                    found = self.fuzzy(text, n=3)
                else:
                    continue
                for p, sim in found:
                    old = hits.get(p)
                    if old is None or (sim, i) > (old.similarity, old.position):
                        hits[p] = TownHit(p, sim, i)
                if found:
                    covered = i + n
                    break   # longest n-gram at this position wins ("Halle Saale" over "Halle")
        towns = {fold(h.place.name) for h in hits.values() if h.place.kind != "suburb"}
        if towns:   # "Stadtfeld Magdeburg": keep only suburbs of a town that is also named
            hits = {p: h for p, h in hits.items() if p.kind != "suburb" or fold(p.parent) in towns}
        return sorted(hits.values(), key=lambda h: (-h.similarity, -h.position, h.place.sort_key()))

    def primary_town(self, query: str) -> Place | None:
        """The town an address most likely refers to: best match, address-final town preferred."""
        hits = self.towns_in(query)
        return hits[0].place if hits else None


@lru_cache(maxsize=1)
def get_gazetteer() -> Gazetteer:
    return Gazetteer.from_file()
