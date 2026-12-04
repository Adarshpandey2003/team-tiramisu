"""Region grid: state boundary, point-in-polygon, ~3 km lattice, and the heatmap computation.

The same lattice definition is used by scripts/precompute_matrix.py (to build
travel_matrix.json) and by /api/region/grid when no matrix exists (haversine fallback).
"""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

from app.settings import DATA_DIR

BOUNDARY_FILE = DATA_DIR / "sachsen-anhalt.geojson"
BBOX = (50.9, 10.5, 53.1, 13.3)          # lat_min, lng_min, lat_max, lng_max
GRID_STEP_KM = 3.0
REF_LAT = 52.0                           # latitude used to convert km -> degrees longitude
KM_PER_DEG_LAT = 111.32

Ring = list[tuple[float, float]]         # (lng, lat) pairs, GeoJSON order
Polygon = list[Ring]                     # outer ring + holes


def steps_deg(step_km: float = GRID_STEP_KM) -> tuple[float, float]:
    dlat = step_km / KM_PER_DEG_LAT
    dlng = step_km / (KM_PER_DEG_LAT * math.cos(math.radians(REF_LAT)))
    return round(dlat, 6), round(dlng, 6)


def load_boundary(path: Path = BOUNDARY_FILE) -> list[Polygon]:
    """All polygons of the (Multi)Polygon features in a GeoJSON file."""
    with path.open(encoding="utf-8") as f:
        gj = json.load(f)
    feats = gj["features"] if gj.get("type") == "FeatureCollection" else [gj]
    polys: list[Polygon] = []
    for ft in feats:
        g = ft["geometry"] if ft.get("type") == "Feature" else ft
        if g["type"] == "Polygon":
            polys.append([[tuple(p) for p in ring] for ring in g["coordinates"]])
        elif g["type"] == "MultiPolygon":
            for poly in g["coordinates"]:
                polys.append([[tuple(p) for p in ring] for ring in poly])
    return polys


def _in_ring(lng: float, lat: float, ring: Ring) -> bool:
    """Ray casting (even-odd rule)."""
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat):
            x_cross = xi + (lat - yi) * (xj - xi) / (yj - yi)
            if lng < x_cross:
                inside = not inside
        j = i
    return inside


def point_in_polygons(lat: float, lng: float, polygons: list[Polygon]) -> bool:
    for poly in polygons:
        if poly and _in_ring(lng, lat, poly[0]) and not any(_in_ring(lng, lat, hole) for hole in poly[1:]):
            return True
    return False


def generate_grid(
    step_km: float = GRID_STEP_KM,
    bbox: tuple[float, float, float, float] = BBOX,
    polygons: list[Polygon] | None = None,
) -> dict:
    """Lattice points inside the boundary. Returns {origin, lat_step, lng_step, grid_step_km, points}."""
    lat_min, lng_min, lat_max, lng_max = bbox
    dlat, dlng = steps_deg(step_km)
    if polygons is None:
        polygons = load_boundary() if BOUNDARY_FILE.exists() else []
    pts: list[list[float]] = []
    n_i = int(math.floor((lat_max - lat_min) / dlat)) + 1
    n_j = int(math.floor((lng_max - lng_min) / dlng)) + 1
    for i in range(n_i):
        lat = lat_min + i * dlat
        for j in range(n_j):
            lng = lng_min + j * dlng
            if not polygons or point_in_polygons(lat, lng, polygons):
                pts.append([round(lat, 5), round(lng, 5)])
    return {"origin": [lat_min, lng_min], "lat_step": dlat, "lng_step": dlng, "grid_step_km": step_km, "points": pts}


# ---------------------------------------------------------------------------------------------
# Heatmap
# ---------------------------------------------------------------------------------------------

@lru_cache(maxsize=2)
def _grid_source(include_extension: bool = False) -> tuple[str, float, float, tuple[tuple[float, float, tuple[tuple[str, float], ...]], ...]]:
    """(provider_name, lat_step, lng_step, ((lat, lng, durations), ...)) from the matrix or haversine."""
    from app.routing.haversine import HaversineProvider
    from app.routing.matrix import MatrixUnavailable, TravelMatrix
    from app.routing.provider import cached_hospitals

    hospitals = cached_hospitals(include_extension)
    ids = {h.id for h in hospitals}
    hav = HaversineProvider(hospitals)
    try:
        m = TravelMatrix.load()
        rows = []
        for r, (lat, lng) in enumerate(m.points):
            d = hav.durations_to_hospitals(lat, lng)    # hospitals not in the matrix
            d.update({hid: v for hid, v in m.row_durations(r).items() if hid in ids})
            rows.append((lat, lng, tuple(d.items())))
        return "matrix", m.dlat, m.dlng, tuple(rows)
    except (MatrixUnavailable, OSError, ValueError, KeyError):
        g = generate_grid(step_km=6.0)
        rows = [(lat, lng, tuple(hav.durations_to_hospitals(lat, lng).items())) for lat, lng in g["points"]]
        return "haversine", g["lat_step"], g["lng_step"], tuple(rows)


def region_grid(race: int | None = 7, lkw_minutes_ago: float | None = None, anticoagulants: bool | None = None,
                profile: str | None = None) -> dict:
    """GeoJSON FeatureCollection<Point, RegionCellProps> for the heatmap (cached per inputs + profile + flag).
    Ground transport only (scene phase); helicopter availability is per case, not per map cell."""
    from app.settings import settings
    return _region_grid(race, lkw_minutes_ago, anticoagulants, profile or settings.time_profile,
                        bool(settings.include_extension_hospitals))


@lru_cache(maxsize=64)
def _region_grid(race: int | None, lkw_minutes_ago: float | None, anticoagulants: bool | None, profile: str,
                 include_extension: bool) -> dict:
    from app.routing import engine
    from app.routing.config import load_time_constants
    from app.routing.provider import cached_hospitals, get_provider

    c, version = load_time_constants(profile=profile)
    hospitals = {h.id: h for h in cached_hospitals(include_extension)}
    source, dlat, dlng, rows = _grid_source(include_extension)
    transfer = get_provider("matrix").transfer

    features = []
    for lat, lng, dur in rows:
        try:
            d = engine.decide(dict(dur), transfer, hospitals, c, race=race, lkw_minutes_ago=lkw_minutes_ago,
                              anticoagulants=anticoagulants, phase="scene")
        except engine.NoHospitalReachable:
            continue
        cell = engine.region_cell(lat, lng, d)
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [lng, lat]},
            "properties": cell.model_dump(exclude={"lat", "lng"}),
        })
    return {
        "type": "FeatureCollection",
        "features": features,
        "cell_size_deg": dlat,
        "cell_size_lng_deg": dlng,
        "routing_provider": source,
        "constants_version": version,
        "time_profile": c.profile,
        "params": {"race": race, "lkw_minutes_ago": lkw_minutes_ago, "anticoagulants": anticoagulants},
    }


def clear_cache() -> None:
    _grid_source.cache_clear()
    _region_grid.cache_clear()
