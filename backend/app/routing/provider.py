"""Routing provider interface + factory (ROUTING_PROVIDER = matrix | haversine | osrm_public).

Every provider answers the same three questions in SECONDS:
  durations_to_hospitals(lat, lng) -> {hospital_id: seconds}
  transfer(h1, h2)                 -> seconds between two hospitals
  route_geometry(a, b)             -> GeoJSON Feature<LineString> | None   (a, b = (lat, lng))
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Protocol, runtime_checkable

from app.routing.models import Hospital
from app.settings import DATA_DIR, settings

HOSPITALS_FILE = DATA_DIR / "hospitals.json"                     # the 14 centers of the challenge handout
EXTENSION_FILE = DATA_DIR / "hospitals_extension.json"           # cross-border extension (off by default)
UNITS_FILE = DATA_DIR / "units.json"


@runtime_checkable
class RoutingProvider(Protocol):
    name: str

    def durations_to_hospitals(self, lat: float, lng: float) -> dict[str, float]: ...

    def transfer(self, h1: str, h2: str) -> float: ...

    def route_geometry(self, a: tuple[float, float], b: tuple[float, float]) -> dict | None: ...


def load_hospitals(path: Path = HOSPITALS_FILE) -> list[Hospital]:
    with path.open(encoding="utf-8") as f:
        return [Hospital(**h) for h in json.load(f)]


def load_hospital_set(include_extension: bool) -> list[Hospital]:
    """Handout hospitals, plus the cross-border extension hospitals if `include_extension`."""
    hs = load_hospitals(HOSPITALS_FILE)
    if include_extension and EXTENSION_FILE.exists():
        known = {h.id for h in hs}
        hs += [h for h in load_hospitals(EXTENSION_FILE) if h.id not in known]
    return hs


@lru_cache(maxsize=2)
def _cached_hospitals(include_extension: bool) -> tuple[Hospital, ...]:
    return tuple(load_hospital_set(include_extension))


def cached_hospitals(include_extension: bool | None = None) -> tuple[Hospital, ...]:
    """Active hospital set (settings.include_extension_hospitals unless given explicitly)."""
    flag = settings.include_extension_hospitals if include_extension is None else include_extension
    return _cached_hospitals(bool(flag))


def load_units(path: Path = UNITS_FILE) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def build_provider(name: str, hospitals: list[Hospital] | tuple[Hospital, ...]) -> RoutingProvider:
    if name == "haversine":
        from app.routing.haversine import HaversineProvider
        return HaversineProvider(hospitals)
    if name == "osrm_public":
        from app.routing.osrm_public import OsrmPublicProvider
        return OsrmPublicProvider(hospitals)
    if name == "matrix":
        from app.routing.matrix import MatrixProvider
        return MatrixProvider(hospitals)
    raise ValueError(f"unknown routing provider {name!r}")


@lru_cache(maxsize=8)
def _get_provider(name: str, include_extension: bool) -> RoutingProvider:
    return build_provider(name, cached_hospitals(include_extension))


def get_provider(name: str) -> RoutingProvider:
    """Cached provider instance over the active hospital set (see cached_hospitals)."""
    return _get_provider(name, bool(settings.include_extension_hospitals))


def effective_provider_name(provider: RoutingProvider) -> str:
    """Name to report in Decision.routing_provider (flags a matrix that fell back)."""
    if provider.name == "matrix" and not getattr(provider, "available", True):
        return "matrix(haversine-fallback)"
    return provider.name
