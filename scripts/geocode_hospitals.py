"""Geocode / cross-check hospital coordinates with OpenStreetMap Nominatim.

    cd backend
    .venv/Scripts/python ../scripts/geocode_hospitals.py               # report drift for all hospitals
    .venv/Scripts/python ../scripts/geocode_hospitals.py --ids DE SDL   # report drift (handout coords are authoritative; --write only for extension work)

Respects the Nominatim usage policy: <= 1 request/s, generic User-Agent, no bulk use.
Coordinates in hospitals.json come from the challenge handout (centers.csv, 2026-12-04) and are
authoritative; this script
reports how far each one is from the Nominatim result for its street address.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import httpx

HOSPITALS = Path(__file__).resolve().parent.parent / "backend" / "data" / "hospitals.json"
NOMINATIM = "https://nominatim.openstreetmap.org/search"
UA = {"User-Agent": "timeisbrain-hackathon/0.1"}

# Street addresses (DSG directory / hospital websites). Structured queries geocode reliably.
ADDRESSES: dict[str, dict[str, str]] = {
    "UKMD": {"street": "Leipziger Straße 44", "postalcode": "39120", "city": "Magdeburg"},
    "KMD": {"street": "Birkenallee 34", "postalcode": "39130", "city": "Magdeburg"},
    "BGH": {"street": "Merseburger Straße 165", "postalcode": "06112", "city": "Halle (Saale)"},
    "MMH": {"street": "Röntgenstraße 1", "postalcode": "06120", "city": "Halle (Saale)"},
    "UKH": {"street": "Ernst-Grube-Straße 40", "postalcode": "06120", "city": "Halle (Saale)"},
    "BBG": {"street": "Kustrenaer Straße 98", "postalcode": "06406", "city": "Bernburg"},
    "WR": {"street": "Ilsenburger Straße 15", "postalcode": "38855", "city": "Wernigerode"},
    "NMB": {"street": "Humboldtstraße 31", "postalcode": "06618", "city": "Naumburg"},
    "DE": {"street": "Auenweg 38", "postalcode": "06847", "city": "Dessau-Roßlau"},
    "SDL": {"street": "Wendstraße 31", "postalcode": "39576", "city": "Stendal"},
    "UEL": {"street": "Hagenskamp 34", "postalcode": "29525", "city": "Uelzen"},
    "LG": {"street": "Bögelstraße 1", "postalcode": "21339", "city": "Lüneburg"},
    "WOB": {"street": "Sauerbruchstraße 7", "postalcode": "38440", "city": "Wolfsburg"},
    "BS": {"street": "Fichtengrund 1", "postalcode": "38126", "city": "Braunschweig"},
    "NDH": {"street": "Dr.-Robert-Koch-Straße 39", "postalcode": "99734", "city": "Nordhausen"},
    "UKL": {"street": "Liebigstraße 20", "postalcode": "04103", "city": "Leipzig"},
    "SGL": {"street": "Delitzscher Straße 141", "postalcode": "04129", "city": "Leipzig"},
    "UKJ": {"street": "Am Klinikum 1", "postalcode": "07747", "city": "Jena"},
    "GER": {"street": "Straße des Friedens 122", "postalcode": "07548", "city": "Gera"},
    "NRP": {"street": "Fehrbelliner Straße 38", "postalcode": "16816", "city": "Neuruppin"},
    "POT": {"street": "Charlottenstraße 72", "postalcode": "14467", "city": "Potsdam"},
}


def km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def geocode(client: httpx.Client, addr: dict[str, str]) -> tuple[float, float] | None:
    r = client.get(NOMINATIM, params={**addr, "country": "Germany", "format": "jsonv2", "limit": 1})
    r.raise_for_status()
    hits = r.json()
    return (float(hits[0]["lat"]), float(hits[0]["lon"])) if hits else None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ids", nargs="*", help="only these hospital ids (default: all with an address)")
    ap.add_argument("--write", action="store_true", help="write geocoded coordinates back to hospitals.json")
    args = ap.parse_args()

    hospitals = json.loads(HOSPITALS.read_text(encoding="utf-8"))
    ids = args.ids or [h["id"] for h in hospitals if h["id"] in ADDRESSES]
    changed = 0
    with httpx.Client(timeout=20, headers=UA) as client:
        for h in hospitals:
            if h["id"] not in ids:
                continue
            addr = ADDRESSES.get(h["id"])
            if addr is None:
                print(f"{h['id']:5} no address on file")
                continue
            try:
                hit = geocode(client, addr)
            except httpx.HTTPError as e:
                print(f"{h['id']:5} error {e}")
                hit = None
            time.sleep(1.1)
            if hit is None:
                print(f"{h['id']:5} not found: {addr}")
                continue
            drift = km(h["lat"], h["lng"], *hit)
            print(f"{h['id']:5} file ({h['lat']:.5f}, {h['lng']:.5f})  nominatim ({hit[0]:.5f}, {hit[1]:.5f})  drift {drift:.2f} km")
            if args.write:
                h["lat"], h["lng"] = round(hit[0], 6), round(hit[1], 6)
                changed += 1
    if args.write and changed:
        HOSPITALS.write_text("[\n" + ",\n".join("  " + json.dumps(h, ensure_ascii=False) for h in hospitals) + "\n]\n",
                             encoding="utf-8")
        print(f"updated {changed} hospital(s) in {HOSPITALS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
