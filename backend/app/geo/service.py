"""search(q): merge online geocoder hits (Photon -> Nominatim fallback) with the offline gazetteer, dedupe, score.

Scoring (0..1, deterministic):
  0.55 * fuzzy token similarity query <-> address   (umlaut-folded, street suffixes stripped; a match that only
                                                       comes from a POI name, e.g. a doctor called "Katharina",
                                                       counts 80 %)
  0.20 * precision weight                           (exact 1.0, street 0.75, town 0.3; reversed for a bare town query)
  0.10 * provider rank                              (1.0 for the provider's first hit, decaying)
  +0.20 if the query names a town and the hit lies in it, -0.10 if it lies elsewhere
  -0.10 if the hit is outside Saxony-Anhalt + margin, -0.05 if the house number differs from the query's
GEOCODER=offline (or every provider failing) -> gazetteer only, precision 'town'.
Never logs the query text.
"""
from __future__ import annotations

import logging
import math
import re
import time
from collections import OrderedDict

from app.geo import online
from app.geo.gazetteer import Gazetteer, Place, get_gazetteer
from app.geo.models import GeoCandidate, GeoSearchResponse
from app.geo.normalize import content_tokens, fold, house_number, token_similarity
from app.geo.online import Hit
from app.settings import settings

log = logging.getLogger(__name__)

_PRECISION_W = {"exact": 1.0, "street": 0.75, "town": 0.3}
_PRECISION_W_TOWN_QUERY = {"exact": 0.2, "street": 0.2, "town": 1.0}
_DEDUP_M = {"exact": 40.0, "street": 150.0, "town": 2500.0}
_CACHE_MAX = 256
_cache: OrderedDict[tuple, list[GeoCandidate]] = OrderedDict()
RETRY_BELOW_SIM = 0.6
_PREPOSITION_RE = re.compile(r"^\s*(?:am|an der|an den|auf dem|im|in der|zum|zur)\s+", re.IGNORECASE)
_SUFFIX_RE = re.compile(r"(?<=\w)(straße|strasse|str\.?)(?=[\s,]|$)", re.IGNORECASE)


def _metres(a: GeoCandidate, b: GeoCandidate) -> float:
    dy = (a.lat - b.lat) * 111_320
    dx = (a.lng - b.lng) * 111_320 * math.cos(math.radians((a.lat + b.lat) / 2))
    return math.hypot(dx, dy)


def _same_town(town: Place, names: set[str]) -> bool:
    """'Magdeburg' ~ 'Magdeburg', 'Halle (Saale)' ~ 'Halle', 'Dessau' ~ 'Dessau-Roßlau'."""
    wanted = {fold(town.town), fold(town.name), fold(town.town.split(" (")[0])}
    have = {fold(n) for n in names} | {fold(n.split(" (")[0]) for n in names}
    return any(w == h or h.startswith(w + " ") or w.startswith(h + " ") for w in wanted for h in have if w and h)


def _town_words(town: Place) -> set[str]:
    return set(fold(town.name).split()) | set(fold(town.label).split()) | {"lutherstadt", "hansestadt"}


def _without_town(q: str, town: Place | None) -> str:
    """Query minus the town's words: the town is scored by the town bonus, the similarity should measure the
    street part ("Breiter Weg 10 Magdeburg" -> "breiter weg 10"). Unchanged if nothing would remain."""
    if town is None:
        return q
    words = _town_words(town)
    rest = [t for t in fold(q).split() if t not in words]
    return " ".join(rest) if content_tokens(" ".join(rest)) else q


def _scored(q: str, hit: Hit, rank: int, town: Place | None, town_only: bool) -> GeoCandidate:
    """Candidate with score; the POI name is dropped from the label unless the query actually matched it
    ("Breiter Weg 10" -> "Breiter Weg 10, 39104 Magdeburg", not "Tag24 News, Breiter Weg 10, ...")."""
    c = hit.candidate
    sq = _without_town(q, town)
    sim = token_similarity(sq, hit.address)
    label = hit.address
    if hit.address != c.label:
        poi_sim = 0.8 * token_similarity(sq, c.label)
        if poi_sim > sim:
            sim, label = poi_sim, c.label
    weights = _PRECISION_W_TOWN_QUERY if town_only else _PRECISION_W
    s = 0.55 * sim + 0.20 * weights[c.precision] + 0.10 / (1 + rank)
    if town is not None:
        s += 0.20 if _same_town(town, hit.towns) else -0.10
    if not online.in_bbox(c.lat, c.lng):
        s -= 0.10
    qn = house_number(q)
    if qn and c.precision == "exact" and qn not in fold(c.label).split():
        s -= 0.05
    return c.model_copy(update={"label": label, "score": round(max(0.0, min(1.0, s)), 3)})


def _gazetteer_hits(gaz: Gazetteer, q: str) -> list[Hit]:
    places = [h.place for h in gaz.towns_in(q)] or [p for p, _ in gaz.fuzzy(q, n=5, cutoff=0.75)]
    return [Hit(GeoCandidate(label=p.label, lat=p.lat, lng=p.lng, precision="town", source="gazetteer", score=0.0),
                {p.name, p.town}, p.label) for p in places[:5]]


def _merge(scored: list[GeoCandidate], limit: int) -> list[GeoCandidate]:
    out: list[GeoCandidate] = []
    for c in sorted(scored, key=lambda c: -c.score):     # stable: online hits win score ties
        if any(o.precision == c.precision and (fold(o.label) == fold(c.label) or _metres(o, c) < _DEDUP_M[c.precision])
               for o in out):
            continue
        out.append(c)
        if len(out) >= limit:
            break
    return out


def _relaxed(q: str) -> str:
    """Looser variant for a retry: no street suffix, no leading preposition ('Am Markt 3' -> 'Markt 3',
    'Katharinenstraße Magdeburg' -> 'Katharinen Magdeburg')."""
    return " ".join(_PREPOSITION_RE.sub("", _SUFFIX_RE.sub("", q)).split())


def _best_street_sim(q: str, hits: list[Hit], town: Place | None) -> float:
    sq = _without_town(q, town)
    return max((max(token_similarity(sq, h.address), 0.8 * token_similarity(sq, h.candidate.label))
                for h in hits if h.candidate.precision != "town"), default=0.0)


async def _online_hits(q: str, limit: int, town: Place | None) -> list[Hit]:
    """Photon; if nothing (or nothing similar) comes back, retry once with _relaxed(q) ('Katharinenstraße' does not
    exist in Magdeburg, 'Katharinen' finds Katharinenkirchhof / Am Katharinenturm); then Nominatim."""
    bias = (town.lat, town.lng) if town else None
    n = max(limit * 2, 8)
    hits: list[Hit] = []
    try:
        hits = await online.timed("photon", online.photon(q, n, bias))
        relaxed = _relaxed(q)
        if relaxed != q and content_tokens(relaxed) and _best_street_sim(q, hits, town) < RETRY_BELOW_SIM:
            hits += await online.timed("photon", online.photon(relaxed, n, bias))
    except online.GeocoderError:
        pass
    if hits:
        return hits
    try:
        return await online.timed("nominatim", online.nominatim(q, max(limit, 5)))
    except online.GeocoderError:
        return []


async def search(q: str, limit: int = 5, mode: str | None = None) -> GeoSearchResponse:
    query = " ".join(q.split())
    mode = mode or settings.geocoder
    key = (mode, fold(query), limit)
    if key in _cache:
        _cache.move_to_end(key)
        return GeoSearchResponse(query=query, candidates=_cache[key])

    t0 = time.perf_counter()
    gaz = get_gazetteer()
    town = gaz.primary_town(query)
    town_only = town is not None and all(t in _town_words(town) for t in content_tokens(query))  # "Wernigerode"
    hits = await _online_hits(query, limit, town) if mode == "online" else []
    online_ok = bool(hits)
    scored = [_scored(query, h, i, town, town_only) for i, h in enumerate(hits)]
    scored += [_scored(query, h, 3, town, town_only) for h in _gazetteer_hits(gaz, query)]
    candidates = _merge(scored, limit)
    log.info("geo search mode=%s online_ok=%s latency_ms=%d count=%d", mode, online_ok,
             (time.perf_counter() - t0) * 1000, len(candidates))

    if online_ok or mode == "offline":      # don't cache a network outage
        _cache[key] = candidates
        if len(_cache) > _CACHE_MAX:
            _cache.popitem(last=False)
    return GeoSearchResponse(query=query, candidates=candidates)


def clear_cache() -> None:
    _cache.clear()
