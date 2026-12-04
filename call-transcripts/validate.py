"""Check the synthetic call files: shape, ids, coordinates inside Saxony-Anhalt (+ margin), label consistency.

Usage: python3 call-transcripts/validate.py
"""
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
FILES = {"calls_de.json": "de", "calls_en.json": "en", "calls_mixed.json": "mixed"}
SIGNS = {"face", "arm", "leg", "speech", "gaze", "vision", "neglect"}
CASE_TYPES = {
    "lvo", "minor_stroke", "wake_up", "anticoagulated", "mimic_hypoglycaemia", "mimic_seizure",
    "mimic_migraine", "mimic_intoxication", "mimic_other", "incomplete_info",
}


def check(path: Path, lang: str) -> list[str]:
    errs: list[str] = []
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list) or len(data) != 20:
        errs.append(f"expected 20 items, got {len(data) if isinstance(data, list) else type(data)}")
        return errs
    ids = Counter(c.get("id") for c in data)
    errs += [f"duplicate id {i}" for i, n in ids.items() if n > 1]
    for c in data:
        cid = c.get("id", "?")
        e = lambda m: errs.append(f"{cid}: {m}")  # noqa: E731
        if c.get("language") != lang:
            e(f"language {c.get('language')!r} != {lang!r}")
        if c.get("case_type") not in CASE_TYPES:
            e(f"unknown case_type {c.get('case_type')!r}")
        loc = c.get("location") or {}
        if not (50.9 <= loc.get("lat", 0) <= 53.1 and 10.5 <= loc.get("lng", 0) <= 13.3):
            e(f"location outside region: {loc}")
        segs = c.get("segments") or []
        if not 8 <= len(segs) <= 24:
            e(f"{len(segs)} segments")
        if any(s.get("speaker") not in ("dispatcher", "caller") or not s.get("text") for s in segs):
            e("bad segment")
        ex = c.get("expected") or {}
        if set(ex.get("stroke_signs", {})) != SIGNS:
            e("stroke_signs keys")
        r = ex.get("race_estimate")
        if not isinstance(r, int) or not 0 <= r <= 9:
            e(f"race_estimate {r!r}")
        elif ex.get("lvo_suspected") != (r >= 5):
            e(f"lvo_suspected {ex.get('lvo_suspected')} but race {r}")
        if ex.get("wake_up_stroke") is True and ex.get("last_known_well_minutes_ago") is not None:
            e("wake-up stroke with a last-known-well time")
        if lang == "mixed" and not c.get("caller_language_note"):
            e("missing caller_language_note")
    return errs


def main() -> int:
    bad = 0
    for name, lang in FILES.items():
        path = HERE / name
        if not path.exists():
            print(f"{name}: missing")
            bad += 1
            continue
        errs = check(path, lang)
        data = json.loads(path.read_text(encoding="utf-8"))
        mix = Counter(c.get("case_type") for c in data)
        print(f"{name}: {len(data)} calls, {'OK' if not errs else f'{len(errs)} problem(s)'}  {dict(mix)}")
        for m in errs:
            print("  -", m)
        bad += len(errs)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
