"""Haversine provider: straight-line distance x detour factor / average speed.

Fully offline; used for unit tests, as the fallback of the other providers and for points
outside the precomputed grid.
"""
from __future__ import annotations

import math
from collections.abc import Iterable

from app.routing.models import Hospital

EARTH_RADIUS_KM = 6371.0088
DETOUR_FACTOR = 1.3
AVG_SPEED_KMH = 70.0


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def drive_seconds(distance_km: float, detour: float = DETOUR_FACTOR, speed_kmh: float = AVG_SPEED_KMH) -> float:
    return distance_km * detour / speed_kmh * 3600.0


class HaversineProvider:
    name = "haversine"

    def __init__(self, hospitals: Iterable[Hospital], detour: float = DETOUR_FACTOR, speed_kmh: float = AVG_SPEED_KMH):
        self.hospitals = {h.id: h for h in hospitals}
        self.detour = detour
        self.speed_kmh = speed_kmh

    def _seconds(self, lat1: float, lng1: float, lat2: float, lng2: float) -> float:
        return drive_seconds(haversine_km(lat1, lng1, lat2, lng2), self.detour, self.speed_kmh)

    def durations_to_hospitals(self, lat: float, lng: float) -> dict[str, float]:
        return {hid: self._seconds(lat, lng, h.lat, h.lng) for hid, h in self.hospitals.items()}

    def duration_between(self, a: tuple[float, float], b: tuple[float, float]) -> float:
        return self._seconds(a[0], a[1], b[0], b[1])

    def transfer(self, h1: str, h2: str) -> float:
        a, b = self.hospitals[h1], self.hospitals[h2]
        return self._seconds(a.lat, a.lng, b.lat, b.lng)

    def route_geometry(self, a: tuple[float, float], b: tuple[float, float]) -> dict | None:
        return None  # no road geometry offline; callers draw a straight line
