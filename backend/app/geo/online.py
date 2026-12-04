"""Online geocoders: Photon (komoot, typo tolerant) primary, Nominatim fallback. Both are public OSM services:
dev/demo with synthetic addresses only; production = self-hosted instances (same APIs, change the URLs).

Never log the query text (an address is personal data). Log provider, latency and result count only.
"""
from __future__ import annotations

import asyncio
import logging
import time
import weakref
from collections.abc import Awaitable
from dataclasses import dataclass
from typing import Any

import httpx

from app.geo.models import GeoCandidate, Precision

log = logging.getLogger(__name__)

PHOTON_URL = "https://photon.komoot.io/api/"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = "timeisbrain-hackathon/0.1"
TIMEOUT_S = 4.0
# Saxony-Anhalt plus a margin for the neighbouring stroke-unit cities (Wolfsburg, Braunschweig, Leipzig, Uelzen).
BBOX = (10.5, 50.9, 13.3, 53.1)          # min lon, min lat, max lon, max lat
CENTER = (51.95, 11.69)                  # lat, lon (roughly Saxony-Anhalt's centre)
NOMINATIM_MIN_INTERVAL_S = 1.0           # usage policy: max 1 request per second



@dataclass
class Hit:
    candidate: GeoCandidate
    towns: set[str]                      # names of the settlement(s) the hit lies in
    address: str                         # label without the POI name (what the query should match)


class RedactGeocoderUrls(logging.Filter):
    """httpx logs every request URL at INFO ('HTTP Request: GET https://photon...?q=<address>'): strip the query
    string for the geocoder hosts so addresses never reach the log."""

    HOSTS = ("photon.komoot.io", "nominatim.openstreetmap.org")

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 2 and any(h in str(args[1]) for h in self.HOSTS):
            record.args = (args[0], str(args[1]).split("?", 1)[0] + "?<redacted>", *args[2:])
        return True


logging.getLogger("httpx").addFilter(RedactGeocoderUrls())


class GeocoderError(Exception):
    """Network / HTTP / parse failure of an online geocoder."""


async def http_get_json(url: str, params: dict[str, Any]) -> Any:
    """Single HTTP seam for both providers (tests monkeypatch this)."""
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_S, headers={"User-Agent": USER_AGENT}) as client:
            r = await client.get(url, params=params)
            r.raise_for_status()
            return r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise GeocoderError(type(e).__name__) from e


def in_bbox(lat: float, lng: float) -> bool:
    return BBOX[1] <= lat <= BBOX[3] and BBOX[0] <= lng <= BBOX[2]


def _join(parts: list[str | None]) -> str:
    return ", ".join(dict.fromkeys(x for x in parts if x))   # drop empties + duplicates, keep order


# ---------------------------------------------------------------- Photon
_PHOTON_TOWN_TYPES = {"city", "district", "locality", "county", "state", "country"}
_ADDRESS_KEYS = {"place", "highway", "building", "boundary"}


def photon_hit(f: dict) -> Hit | None:
    try:
        lng, lat = (float(x) for x in f["geometry"]["coordinates"][:2])
    except (KeyError, TypeError, ValueError):
        return None
    p = f.get("properties") or {}
    typ, name, street, hn = p.get("type"), p.get("name"), p.get("street"), p.get("housenumber")
    city = p.get("city") or (name if typ == "city" else None)
    place_line = " ".join(x for x in (p.get("postcode"), city) if x)
    poi = name if name and p.get("osm_key") not in _ADDRESS_KEYS and typ not in _PHOTON_TOWN_TYPES else None
    precision: Precision
    if hn and (street or name):
        precision = "exact"
        label = _join([poi if poi != street else None, f"{street or name} {hn}", place_line])
    elif typ == "street" or street:
        precision = "street"
        label = _join([poi, street or name, p.get("district"), place_line])
    else:
        precision = "town"
        label = _join([name, city, None if city else p.get("county")])
    if not label:
        return None
    towns = {x for x in (city, p.get("district"), p.get("locality"), name if precision == "town" else None) if x}
    address = label.removeprefix(f"{poi}, ") if poi else label
    return Hit(GeoCandidate(label=label, lat=lat, lng=lng, precision=precision, source="photon", score=0.0),
               towns, address)


async def photon(q: str, limit: int, bias: tuple[float, float] | None = None) -> list[Hit]:
    lat, lon = bias or CENTER
    params = {"q": q, "lang": "de", "limit": limit, "lat": lat, "lon": lon,
              "bbox": ",".join(str(x) for x in BBOX)}
    data = await http_get_json(PHOTON_URL, params)
    if not isinstance(data, dict):
        raise GeocoderError("unexpected photon response")
    return [h for f in data.get("features") or [] if isinstance(f, dict) and (h := photon_hit(f))]


# ---------------------------------------------------------------- Nominatim
_nominatim_locks: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock]" = weakref.WeakKeyDictionary()
_nominatim_last = 0.0
_NOMINATIM_TOWN_KEYS = ("city", "town", "village", "municipality", "suburb", "city_district", "hamlet")


def nominatim_hit(r: dict) -> Hit | None:
    try:
        lat, lng = float(r["lat"]), float(r["lon"])
    except (KeyError, TypeError, ValueError):
        return None
    a = r.get("address") or {}
    road, hn = a.get("road") or a.get("pedestrian") or a.get("footway"), a.get("house_number")
    town = next((a[k] for k in ("city", "town", "village", "municipality") if a.get(k)), None)
    place_line = " ".join(x for x in (a.get("postcode"), town) if x)
    name = r.get("name")
    poi = name if name and name not in (road, town) and r.get("category") not in ("highway", "place",
                                                                                   "boundary", "building") else None
    precision: Precision
    if hn and road:
        precision, label = "exact", _join([poi, f"{road} {hn}", place_line])
    elif r.get("category") == "highway" or r.get("addresstype") == "road" or road:
        precision, label = "street", _join([poi, road or name, a.get("suburb"), place_line])
    else:
        precision, label = "town", _join([name or town, town])
    if not label:
        return None
    towns = {a[k] for k in _NOMINATIM_TOWN_KEYS if a.get(k)}
    address = label.removeprefix(f"{poi}, ") if poi and precision != "town" else label
    return Hit(GeoCandidate(label=label, lat=lat, lng=lng, precision=precision, source="nominatim", score=0.0),
               towns, address)


async def nominatim(q: str, limit: int) -> list[Hit]:
    global _nominatim_last
    params = {"q": q, "format": "jsonv2", "addressdetails": 1, "limit": limit, "countrycodes": "de",
              "accept-language": "de", "bounded": 0,
              "viewbox": f"{BBOX[0]},{BBOX[3]},{BBOX[2]},{BBOX[1]}"}
    lock = _nominatim_locks.setdefault(asyncio.get_running_loop(), asyncio.Lock())
    async with lock:                 # serialise + throttle to <= 1 req/s across the process
        wait = NOMINATIM_MIN_INTERVAL_S - (time.monotonic() - _nominatim_last)
        if wait > 0:
            await asyncio.sleep(wait)
        try:
            data = await http_get_json(NOMINATIM_URL, params)
        finally:
            _nominatim_last = time.monotonic()
    if not isinstance(data, list):
        raise GeocoderError("unexpected nominatim response")
    return [h for r in data if isinstance(r, dict) and (h := nominatim_hit(r))]


async def timed(provider: str, call: Awaitable[list[Hit]]) -> list[Hit]:
    """Await a provider call and log provider / latency / count -- never the query text."""
    t0 = time.perf_counter()
    try:
        res = await call
    except GeocoderError as e:
        log.warning("geocode provider=%s failed error=%s latency_ms=%d", provider, e,
                    (time.perf_counter() - t0) * 1000)
        raise
    log.info("geocode provider=%s latency_ms=%d count=%d", provider, (time.perf_counter() - t0) * 1000, len(res))
    return res
