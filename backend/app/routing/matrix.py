"""Matrix provider (default): offline lookup in data/travel_matrix.json.

The JSON is produced once by scripts/precompute_matrix.py from the public OSRM table API:
a ~3 km grid over Saxony-Anhalt x all hospitals, plus a hospital x hospital transfer matrix.

Lookup for an arbitrary click: take the 4 nearest grid points, add a short straight-line
"access leg" from the click to each grid point at 40 km/h, and blend by inverse distance.
Grid points in forests/fields get snapped by OSRM to the nearest (often slow) track, which can
inflate their times by 10+ min; candidates more than OUTLIER_TOL_S slower than the best
candidate are therefore dropped before blending.
Hospitals missing from the matrix and points outside the grid fall back to haversine.
"""
from __future__ import annotations

import json
import logging
import math
from collections.abc import Iterable
from pathlib import Path

from app.routing.haversine import HaversineProvider, haversine_km
from app.routing.models import Hospital
from app.settings import DATA_DIR

log = logging.getLogger(__name__)

MATRIX_FILE = DATA_DIR / "travel_matrix.json"
ACCESS_SPEED_KMH = 40.0
K_NEAREST = 4
MIN_WEIGHT_DIST_KM = 0.05     # avoid division by zero when the click sits on a grid point
OUTLIER_TOL_S = 300.0         # drop grid candidates > 5 min slower than the best one


class MatrixUnavailable(RuntimeError):
    pass


class TravelMatrix:
    """Parsed travel_matrix.json with a lattice index for nearest-point search."""

    def __init__(self, data: dict):
        self.meta = {k: v for k, v in data.items() if k not in ("grid_points", "durations_s", "transfer_s")}
        self.lat0, self.lng0 = data["origin"]
        self.dlat = float(data["lat_step"])
        self.dlng = float(data["lng_step"])
        self.step_km = float(data.get("grid_step_km", 3.0))
        self.points: list[tuple[float, float]] = [(p[0], p[1]) for p in data["grid_points"]]
        self.hospital_ids: list[str] = list(data["hospital_ids"])
        self.col = {hid: i for i, hid in enumerate(self.hospital_ids)}
        self.durations: list[list[int | None]] = data["durations_s"]
        self.transfers: list[list[int | None]] = data.get("transfer_s") or []
        if len(self.durations) != len(self.points):
            raise MatrixUnavailable("durations_s rows != grid_points")
        self.index: dict[tuple[int, int], int] = {}
        for row, (lat, lng) in enumerate(self.points):
            self.index[(round((lat - self.lat0) / self.dlat), round((lng - self.lng0) / self.dlng))] = row

    @classmethod
    def load(cls, path: Path = MATRIX_FILE) -> TravelMatrix:
        if not path.exists():
            raise MatrixUnavailable(f"{path.name} not found")
        with path.open(encoding="utf-8") as f:
            return cls(json.load(f))

    def nearest(self, lat: float, lng: float, k: int = K_NEAREST, radius_cells: int = 2) -> list[tuple[float, int]]:
        """Up to k (distance_km, row) pairs of the nearest grid points within `radius_cells`."""
        fi = (lat - self.lat0) / self.dlat
        fj = (lng - self.lng0) / self.dlng
        cands: list[tuple[float, int]] = []
        for i in range(math.floor(fi) - radius_cells + 1, math.floor(fi) + radius_cells + 1):
            for j in range(math.floor(fj) - radius_cells + 1, math.floor(fj) + radius_cells + 1):
                row = self.index.get((i, j))
                if row is not None:
                    plat, plng = self.points[row]
                    cands.append((haversine_km(lat, lng, plat, plng), row))
        cands.sort()
        return cands[:k]

    def row_durations(self, row: int) -> dict[str, float]:
        return {hid: float(v) for hid, v in zip(self.hospital_ids, self.durations[row]) if v is not None}

    def transfer(self, h1: str, h2: str) -> float | None:
        i, j = self.col.get(h1), self.col.get(h2)
        if i is None or j is None or not self.transfers:
            return None
        v = self.transfers[i][j]
        return None if v is None else float(v)


class MatrixProvider:
    name = "matrix"

    def __init__(self, hospitals: Iterable[Hospital], path: Path = MATRIX_FILE, max_snap_km: float | None = None):
        self.hospitals = {h.id: h for h in hospitals}
        self.fallback = HaversineProvider(self.hospitals.values())
        self.matrix: TravelMatrix | None
        try:
            self.matrix = TravelMatrix.load(path)
        except (MatrixUnavailable, OSError, ValueError, KeyError) as e:
            log.warning("travel matrix unavailable (%s); matrix provider falls back to haversine", e)
            self.matrix = None
        step = self.matrix.step_km if self.matrix else 3.0
        self.max_snap_km = max_snap_km if max_snap_km is not None else 2.0 * step

    @property
    def available(self) -> bool:
        return self.matrix is not None

    def durations_to_hospitals(self, lat: float, lng: float) -> dict[str, float]:
        base = self.fallback.durations_to_hospitals(lat, lng)
        m = self.matrix
        if m is None:
            return base
        near = m.nearest(lat, lng)
        if not near or near[0][0] > self.max_snap_km:
            return base   # outside the precomputed grid
        out = dict(base)
        for hid in self.hospitals:
            col = m.col.get(hid)
            if col is None:
                continue
            cands = [(dist_km, m.durations[row][col] + dist_km / ACCESS_SPEED_KMH * 3600.0)
                     for dist_km, row in near if m.durations[row][col] is not None]
            if not cands:
                continue
            best = min(t for _, t in cands)
            num = den = 0.0
            for dist_km, t in cands:
                if t - best > OUTLIER_TOL_S:
                    continue
                w = 1.0 / max(dist_km, MIN_WEIGHT_DIST_KM)
                num += w * t
                den += w
            out[hid] = num / den
        return out

    def transfer(self, h1: str, h2: str) -> float:
        if h1 == h2:
            return 0.0
        if self.matrix is not None:
            v = self.matrix.transfer(h1, h2)
            if v is not None:
                return v
        return self.fallback.transfer(h1, h2)

    def route_geometry(self, a: tuple[float, float], b: tuple[float, float]) -> dict | None:
        return None  # geometry comes from osrm_public (see service.py)
