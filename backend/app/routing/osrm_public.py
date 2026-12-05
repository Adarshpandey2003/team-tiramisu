"""Live routing against the public OSRM demo server (router.project-osrm.org).

Used for route polylines on the map and as an optional "exact" provider for single cases.
Only synthetic demo coordinates should ever be sent here (third-party server); in production
you would self-host OSRM. Every call has a short timeout and falls back to haversine /
straight lines, and a small circuit breaker stops hammering the server when it is down.
Coordinates are never logged.
"""
from __future__ import annotations

import logging
import time
from collections.abc import Iterable
from functools import lru_cache

import httpx

from app.routing.haversine import HaversineProvider, haversine_km
from app.routing.instructions import steps_from_osrm
from app.routing.models import Hospital
from app.settings import settings

log = logging.getLogger(__name__)


class RedactOsrmUrls(logging.Filter):
    """httpx logs every request URL at INFO ('HTTP Request: GET https://router.project-osrm.org/route/v1/driving/
    <lng,lat;lng,lat>?...'): the coordinates sit in the path (live ambulance positions while the crew navigates),
    so everything after /driving/ is dropped for OSRM URLs."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 2 and "/driving/" in str(args[1]):
            record.args = (args[0], str(args[1]).split("/driving/", 1)[0] + "/driving/<redacted>", *args[2:])
        return True


logging.getLogger("httpx").addFilter(RedactOsrmUrls())

USER_AGENT = "timeisbrain-hackathon/0.1"
DEFAULT_TIMEOUT_S = 4.0
BREAKER_COOLDOWN_S = 60.0


def straight_line_feature(a: tuple[float, float], b: tuple[float, float], duration_s: float | None = None) -> dict:
    """GeoJSON LineString between (lat, lng) points; used when OSRM is not reachable."""
    dist = haversine_km(a[0], a[1], b[0], b[1])
    if duration_s is None:
        duration_s = HaversineProvider([]).duration_between(a, b)
    return {
        "type": "Feature",
        "geometry": {"type": "LineString", "coordinates": [[a[1], a[0]], [b[1], b[0]]]},
        "properties": {"source": "straight", "duration_min": round(duration_s / 60.0, 1), "distance_km": round(dist, 1)},
    }


class OsrmPublicProvider:
    name = "osrm_public"

    def __init__(self, hospitals: Iterable[Hospital], base_url: str | None = None, timeout_s: float = DEFAULT_TIMEOUT_S):
        self.hospitals = {h.id: h for h in hospitals}
        self.base_url = (base_url or settings.osrm_public_url).rstrip("/")
        self.timeout_s = timeout_s
        self.fallback = HaversineProvider(self.hospitals.values())
        self._down_until = 0.0
        self._transfer_cache: dict[tuple[str, str], float] = {}

    # -- http helpers -------------------------------------------------------------------
    def _get(self, path: str, params: dict) -> dict | None:
        if time.monotonic() < self._down_until:
            return None
        try:
            r = httpx.get(f"{self.base_url}{path}", params=params, timeout=self.timeout_s,
                          headers={"User-Agent": USER_AGENT})
            r.raise_for_status()
            data = r.json()
            if data.get("code") != "Ok":
                raise ValueError(f"OSRM code {data.get('code')}")
            return data
        except (httpx.HTTPError, ValueError) as e:
            log.warning("public OSRM unavailable (%s); falling back for %.0f s", type(e).__name__, BREAKER_COOLDOWN_S)
            self._down_until = time.monotonic() + BREAKER_COOLDOWN_S
            return None

    @staticmethod
    def _coords(points: list[tuple[float, float]]) -> str:
        return ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in points)

    # -- provider interface -----------------------------------------------------------------
    def durations_to_hospitals(self, lat: float, lng: float) -> dict[str, float]:
        ids = list(self.hospitals)
        pts = [(lat, lng)] + [(self.hospitals[h].lat, self.hospitals[h].lng) for h in ids]
        data = self._get(f"/table/v1/driving/{self._coords(pts)}", {"sources": "0", "annotations": "duration"})
        out = self.fallback.durations_to_hospitals(lat, lng)
        if data:
            for hid, v in zip(ids, data["durations"][0][1:]):
                if v is not None:
                    out[hid] = float(v)
        return out

    def transfer(self, h1: str, h2: str) -> float:
        if h1 == h2:
            return 0.0
        key = (h1, h2)
        if key not in self._transfer_cache:
            a, b = self.hospitals[h1], self.hospitals[h2]
            feat = self.route_geometry((a.lat, a.lng), (b.lat, b.lng))
            if feat is None:
                return self.fallback.transfer(h1, h2)
            self._transfer_cache[key] = feat["properties"]["duration_min"] * 60.0
        return self._transfer_cache[key]

    def route_geometry(self, a: tuple[float, float], b: tuple[float, float]) -> dict | None:
        """GeoJSON Feature<LineString> {source:"osrm", duration_min, distance_km} or None."""
        data = self._get(f"/route/v1/driving/{self._coords([a, b])}",
                         {"overview": "simplified", "geometries": "geojson", "steps": "false"})
        if not data or not data.get("routes"):
            return None
        route = data["routes"][0]
        return {
            "type": "Feature",
            "geometry": route["geometry"],
            "properties": {"source": "osrm", "duration_min": round(route["duration"] / 60.0, 1),
                           "distance_km": round(route["distance"] / 1000.0, 1)},
        }

    def route_steps(self, a: tuple[float, float], b: tuple[float, float], destination: str | None = None) -> dict | None:
        """Full-resolution road polyline + turn-by-turn steps (English instructions), or None if OSRM is down."""
        data = self._get(f"/route/v1/driving/{self._coords([a, b])}",
                         {"overview": "full", "geometries": "geojson", "steps": "true"})
        if not data or not data.get("routes"):
            return None
        route = data["routes"][0]
        return {
            "type": "Feature",
            "geometry": route["geometry"],
            "properties": {"source": "osrm", "duration_min": round(route["duration"] / 60.0, 1),
                           "distance_km": round(route["distance"] / 1000.0, 1),
                           "duration_s": round(float(route["duration"]), 1),
                           "distance_m": round(float(route["distance"]), 1),
                           "steps_available": True, "fallback_reason": None,
                           "steps": steps_from_osrm(route, destination)},
        }


@lru_cache(maxsize=1)
def _geometry_client() -> OsrmPublicProvider:
    return OsrmPublicProvider([], timeout_s=3.0)


def leg_feature(a: tuple[float, float], b: tuple[float, float], fallback_duration_s: float | None = None) -> dict:
    """Road polyline from public OSRM, or a straight line if it is unreachable."""
    feat = _geometry_client().route_geometry(a, b)
    return feat if feat is not None else straight_line_feature(a, b, fallback_duration_s)


def leg_feature_with_steps(a: tuple[float, float], b: tuple[float, float], fallback_duration_s: float | None = None,
                           destination: str | None = None) -> dict:
    """Road polyline with turn-by-turn steps from public OSRM; a straight line without steps if it is unreachable."""
    feat = _geometry_client().route_steps(a, b, destination)
    if feat is not None:
        return feat
    feat = straight_line_feature(a, b, fallback_duration_s)
    p = feat["properties"]
    p.update({
        "duration_s": round(p["duration_min"] * 60.0, 1),
        "distance_m": round(haversine_km(a[0], a[1], b[0], b[1]) * 1000.0, 1),
        "steps_available": False,
        "fallback_reason": "Road routing (OSRM) unreachable: straight line, no turn-by-turn",
        "steps": [],
    })
    return feat
