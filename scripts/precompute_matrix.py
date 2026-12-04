"""Precompute backend/data/travel_matrix.json from the public OSRM table API (run once).

    cd backend
    .venv/Scripts/python ../scripts/precompute_matrix.py            # ~3 km grid, ~30 requests
    .venv/Scripts/python ../scripts/precompute_matrix.py --dry-run  # only count grid points

Columns = the 14 handout hospitals (data/hospitals.json) PLUS the cross-border extension hospitals
(data/hospitals_extension.json), so INCLUDE_EXTENSION_HOSPITALS can be toggled without re-running.
The grid points of an existing travel_matrix.json are reused (same lattice; --new-grid regenerates).

1. ~3 km lattice over the Saxony-Anhalt bbox, clipped to data/sachsen-anhalt.geojson
   (own point-in-polygon, see app/routing/grid.py).
2. OSRM /table with sources = grid chunk, destinations = all hospitals; <= 100 coordinates per
   request, <= 1 request/s, retries with exponential backoff, generic User-Agent.
3. One extra request for the hospital x hospital transfer matrix.
4. Compact JSON, durations rounded to whole seconds (null = unroutable).

If the public OSRM server fails persistently, the OpenRouteService matrix API is used when
OPENROUTESERVICE_API_KEY is set; otherwise the script exits without writing and the app keeps
using its haversine fallback.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import httpx

BACKEND = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND))

from app.routing.grid import GRID_STEP_KM, generate_grid  # noqa: E402
from app.routing.haversine import haversine_km  # noqa: E402
from app.routing.provider import load_hospital_set  # noqa: E402

OSRM = os.environ.get("OSRM_PUBLIC_URL", "https://router.project-osrm.org").rstrip("/")
ORS_URL = "https://api.openrouteservice.org/v2/matrix/driving-car"
UA = {"User-Agent": "timeisbrain-hackathon/0.1"}
OUT = BACKEND / "data" / "travel_matrix.json"
MAX_COORDS = 100


class RoutingFailed(RuntimeError):
    pass


def coords_str(points: list[tuple[float, float]]) -> str:
    return ";".join(f"{lng:.5f},{lat:.5f}" for lat, lng in points)


def osrm_table(client: httpx.Client, sources: list[tuple[float, float]], dests: list[tuple[float, float]],
               retries: int = 5) -> list[list[float | None]]:
    pts = sources + dests
    params = {
        "sources": ";".join(str(i) for i in range(len(sources))),
        "destinations": ";".join(str(len(sources) + i) for i in range(len(dests))),
        "annotations": "duration",
    }
    url = f"{OSRM}/table/v1/driving/{coords_str(pts)}"
    for attempt in range(retries):
        try:
            r = client.get(url, params=params)
            if r.status_code == 429 or r.status_code >= 500:
                raise httpx.HTTPStatusError(f"HTTP {r.status_code}", request=r.request, response=r)
            r.raise_for_status()
            data = r.json()
            if data.get("code") != "Ok":
                raise ValueError(f"OSRM code {data.get('code')}: {data.get('message')}")
            return data["durations"]
        except (httpx.HTTPError, ValueError) as e:
            wait = 2 ** (attempt + 1)
            print(f"  attempt {attempt + 1}/{retries} failed ({e}); retry in {wait}s", flush=True)
            time.sleep(wait)
    raise RoutingFailed("public OSRM failed persistently")


def ors_table(client: httpx.Client, sources: list[tuple[float, float]], dests: list[tuple[float, float]],
              key: str) -> list[list[float | None]]:
    pts = sources + dests
    body = {"locations": [[lng, lat] for lat, lng in pts],
            "sources": list(range(len(sources))),
            "destinations": list(range(len(sources), len(pts))),
            "metrics": ["duration"]}
    r = client.post(ORS_URL, json=body, headers={"Authorization": key})
    r.raise_for_status()
    return r.json()["durations"]


def to_int(rows: list[list[float | None]]) -> list[list[int | None]]:
    return [[None if v is None else int(round(v)) for v in row] for row in rows]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--step-km", type=float, default=GRID_STEP_KM)
    ap.add_argument("--sleep", type=float, default=1.1, help="seconds between requests (<= 1 req/s)")
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-extension", action="store_true", help="only the 14 handout hospitals")
    ap.add_argument("--new-grid", action="store_true", help="regenerate the lattice instead of reusing --out's grid")
    args = ap.parse_args()

    hospitals = load_hospital_set(include_extension=not args.no_extension)
    hpts = [(h.lat, h.lng) for h in hospitals]
    grid = generate_grid(step_km=args.step_km)
    if not args.new_grid and args.out.exists():
        old = json.loads(args.out.read_text(encoding="utf-8"))
        if old.get("grid_step_km") == args.step_km:
            grid = {k: old[k] for k in ("origin", "lat_step", "lng_step")} | {"points": old["grid_points"]}
            print(f"reusing {len(grid['points'])} grid points from {args.out.name}")
    points = [(p[0], p[1]) for p in grid["points"]]
    chunk = MAX_COORDS - len(hpts)
    n_req = -(-len(points) // chunk) + 1
    print(f"{len(points)} grid points x {len(hpts)} hospitals, chunk {chunk} -> {n_req} requests")
    if args.dry_run:
        return 0

    ors_key = os.environ.get("OPENROUTESERVICE_API_KEY", "")
    source = f"osrm_public {OSRM}"
    durations: list[list[int | None]] = []
    with httpx.Client(timeout=60, headers=UA) as client:
        def table(src, dst):
            nonlocal source
            try:
                return osrm_table(client, src, dst)
            except RoutingFailed:
                if not ors_key:
                    raise
                source = "openrouteservice"
                return ors_table(client, src, dst, ors_key)

        try:
            for k in range(0, len(points), chunk):
                part = points[k:k + chunk]
                durations += to_int(table(part, hpts))
                print(f"  {min(k + chunk, len(points))}/{len(points)}", flush=True)
                time.sleep(args.sleep)
            transfer = to_int(table(hpts, hpts))
        except (RoutingFailed, httpx.HTTPError) as e:
            print(f"ERROR: {e}. No matrix written; the app keeps using haversine.", file=sys.stderr)
            return 1

    out = {
        "version": 1,
        "created_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "source": source,
        "note": "Drive durations in seconds (int, null = unroutable). Rows = grid_points, cols = hospital_ids.",
        "grid_step_km": args.step_km,
        "origin": grid["origin"],
        "lat_step": grid["lat_step"],
        "lng_step": grid["lng_step"],
        "hospital_ids": [h.id for h in hospitals],
        "grid_points": grid["points"],
        "durations_s": durations,
        "transfer_s": transfer,
    }
    args.out.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {args.out} ({args.out.stat().st_size // 1024} KB)")

    # sanity: Magdeburg centre -> Uniklinikum Halle, matrix lookup vs live OSRM route
    sys.path.insert(0, str(BACKEND))
    from app.routing.matrix import MatrixProvider
    mp = MatrixProvider(hospitals, path=args.out)
    md = (52.13, 11.63)
    ukh = next((h for h in hospitals if h.id == "UKH"), None)
    if ukh:
        m_min = mp.durations_to_hospitals(*md)["UKH"] / 60
        try:
            r = httpx.get(f"{OSRM}/route/v1/driving/{coords_str([md, (ukh.lat, ukh.lng)])}",
                          params={"overview": "false"}, headers=UA, timeout=20).json()
            live = r["routes"][0]["duration"] / 60
            print(f"sanity Magdeburg->UKH: matrix {m_min:.1f} min vs OSRM route {live:.1f} min "
                  f"({(m_min - live) / live * 100:+.1f}%), straight {haversine_km(*md, ukh.lat, ukh.lng):.0f} km")
        except (httpx.HTTPError, KeyError, ValueError) as e:
            print(f"sanity check skipped ({e})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
