"""Build backend/data/places_st.json (offline gazetteer) from the OpenStreetMap Overpass API. Run ONCE, commit the JSON.

    cd backend
    .venv/Scripts/python ../scripts/build_gazetteer.py
    .venv/Scripts/python ../scripts/build_gazetteer.py --reprocess   # only redo post-processing of the JSON

Contents: every place=city|town|village|suburb node inside Saxony-Anhalt (ISO3166-2 DE-ST), plus the
neighbouring cities that host stroke units we route to (Uelzen, Lüneburg, Leipzig, Braunschweig, Wolfsburg).
Two requests, throttled, generic User-Agent. Data (c) OpenStreetMap contributors, ODbL.
Output format (compact, one place per line):
    {"source": ..., "fields": ["name","lat","lng","kind","pop","parent"], "places": [[...], ...]}
`parent` = town a suburb belongs to (is_in tag, else nearest city/town within 12 km), else "".
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import httpx

OUT = Path(__file__).resolve().parent.parent / "backend" / "data" / "places_st.json"
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter"]
UA = {"User-Agent": "timeisbrain-hackathon/0.1"}
NEIGHBOURS = ["Uelzen", "Lüneburg", "Leipzig", "Braunschweig", "Wolfsburg"]

Q_STATE = """
[out:json][timeout:120];
area["ISO3166-2"="DE-ST"][admin_level=4]->.st;
node(area.st)[place~"^(city|town|village|suburb)$"][name];
out;
"""
Q_NEIGHBOURS = """
[out:json][timeout:60];
node[place~"^(city|town)$"]["name"~"^({names})$"](50.9,9.9,53.6,13.5);
out;
"""


def fetch(client: httpx.Client, query: str) -> list[dict]:
    last: Exception | None = None
    for attempt in range(5):
        for url in OVERPASS:  # public instances are often overloaded (502/504): try mirrors, then wait and retry
            try:
                r = client.post(url, data={"data": query})
                r.raise_for_status()
                return r.json()["elements"]
            except (httpx.HTTPError, ValueError, KeyError) as e:
                last = e
                print(f"overpass {url} failed: {e!r}", file=sys.stderr)
                time.sleep(5)
        time.sleep(15 * 2 ** attempt)  # exponential backoff, as the server asks for
    raise RuntimeError("all Overpass instances failed") from last


def to_row(el: dict) -> list:
    t = el.get("tags", {})
    pop = t.get("population", "").replace(".", "").replace(" ", "")
    parent = t.get("is_in:town") or t.get("is_in:city") or t.get("is_in:municipality") or ""
    if parent and "," in parent:
        parent = parent.split(",")[0].strip()
    return [t["name"], round(el["lat"], 5), round(el["lon"], 5), t["place"],
            int(pop) if pop.isdigit() else 0, parent if t["place"] == "suburb" else ""]


def km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def assign_parents(rows: list[list]) -> None:
    """Suburbs without is_in tag get the nearest city/town (within 12 km) as parent: 'Stadtfeld Ost, Magdeburg'."""
    towns = [r for r in rows if r[3] in ("city", "town")]
    for r in rows:
        if r[3] != "suburb" or r[5] or not towns:
            continue
        best = min(towns, key=lambda t: km(r[1], r[2], t[1], t[2]) / (1 + math.log10(1 + t[4])))
        if km(r[1], r[2], best[1], best[2]) <= 12:
            r[5] = best[0]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reprocess", action="store_true", help="re-run post-processing on the existing JSON")
    args = ap.parse_args()
    if args.reprocess:
        rows = json.loads(OUT.read_text(encoding="utf-8"))["places"]
    else:
        with httpx.Client(headers=UA, timeout=180) as client:
            state = fetch(client, Q_STATE)
            time.sleep(5)  # be polite to the public Overpass instance
            neigh = fetch(client, Q_NEIGHBOURS.replace("{names}", "|".join(NEIGHBOURS)))
        rows, seen = [], set()
        for el in state + neigh:
            row = to_row(el)
            key = (row[0], round(row[1], 2), round(row[2], 2))
            if key in seen:
                continue
            seen.add(key)
            rows.append(row)
    assign_parents(rows)
    order = {"city": 0, "town": 1, "village": 2, "suburb": 3}
    rows.sort(key=lambda r: (order[r[3]], -r[4], r[0]))
    lines = ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows)
    OUT.write_text(
        '{"source":"OpenStreetMap contributors (ODbL), Overpass API, scripts/build_gazetteer.py",\n'
        '"fields":["name","lat","lng","kind","pop","parent"],\n"places":[\n' + lines + "\n]}\n",
        encoding="utf-8")
    kinds = {k: sum(1 for r in rows if r[3] == k) for k in order}
    print(f"wrote {OUT} places={len(rows)} {kinds} bytes={OUT.stat().st_size}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
