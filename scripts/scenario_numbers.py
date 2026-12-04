"""Print the SHOW-01..08 decision tables used in docs/scenario-numbers.md (markdown to stdout).

    cd backend
    .venv/Scripts/python ../scripts/scenario_numbers.py > /tmp/numbers.md

Uses the active routing provider (default: offline matrix) and hospital set; no ground truth is read.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.routing.config import load_time_constants  # noqa: E402
from app.routing.scenarios import decide_for_scenario, load_handout_scenarios, scene_lkw_minutes  # noqa: E402

PROFILES = ("realistic", "target")
MODES = ("rule", "expected")


def short(d) -> str:
    k = "MS" if d.recommended == "mothership" else "DS"
    air = " ✈" if d.recommended_transport_mode == "air" else ""
    return f"{k} {d.recommended_hospital_id}{air}"


def fmt(x) -> str:
    return "–" if x is None else f"{x:.1f}"


def summary(rows) -> None:
    print("| Case | Situation | RACE (p_lvo) | Heli | "
          + " | ".join(f"{p} / {m}" for p in PROFILES for m in MODES) + " |")
    print("|---|---|---|---|" + "---|" * (len(PROFILES) * len(MODES)))
    for r in rows:
        cells = []
        for p in PROFILES:
            for m in MODES:
                d = decide_for_scenario(r, p, m)
                cells.append(short(d))
        d0 = decide_for_scenario(r, "realistic", "rule")
        print(f"| {r.case_id} | {r.title} | {r.race_score} ({d0.p_lvo:.2f}) | {'yes' if r.helicopter_available else 'no'} | "
              + " | ".join(cells) + " |")


def numbers(rows) -> None:
    print("| Case | Profile | Transport | A: drip-and-ship needle / groin | B: mothership needle / groin | "
          "Groin saved by B | Needle delay of B | Flags |")
    print("|---|---|---|---|---|---|---|---|")
    for r in rows:
        for p in PROFILES:
            for heli in ([None, False] if r.helicopter_available else [None]):
                d = decide_for_scenario(r, p, "rule", helicopter=heli)
                a, b = d.strategies
                first = a.first_hospital_id + ("✈" if a.transport_mode == "air" else "")
                if a.thrombectomy_hospital_id != a.first_hospital_id:
                    first += "→" + a.thrombectomy_hospital_id + ("✈" if a.transfer_mode == "air" else "")
                bh = b.first_hospital_id + ("✈" if b.transport_mode == "air" else "")
                saved = a.groin_min - b.groin_min
                delay = None if (a.needle_min is None or b.needle_min is None) else b.needle_min - a.needle_min
                print(f"| {r.case_id} | {p} | {'heli' if d.helicopter_available else 'ground'} | "
                      f"{first} {fmt(a.needle_min)} / {a.groin_min:.1f} | {bh} {fmt(b.needle_min)} / {b.groin_min:.1f} | "
                      f"{saved:.1f} | {fmt(delay)} | {', '.join(d.flags) or '–'} |")


def detail(row, helicopter_options) -> None:
    for p in PROFILES:
        c, version = load_time_constants(profile=p)
        print(f"\n**Profile `{p}`** (`{version}`), LKW at the scene decision point = "
              f"{row.last_known_well_to_call_min:.0f} + {row.ambulance_response_min:.0f} response + "
              f"{c.on_scene_min:.0f} on scene = **{scene_lkw_minutes(row, p):.0f} min**\n")
        print("| Transport | Strategy | First hospital (mode) | First leg | Transfer (mode) | Needle | Groin | "
              "Onset→groin | E[treat] | Rule | Expected |")
        print("|---|---|---|---|---|---|---|---|---|---|---|")
        for heli in helicopter_options:
            rule = decide_for_scenario(row, p, "rule", helicopter=heli)
            exp = decide_for_scenario(row, p, "expected", helicopter=heli)
            label = "helicopter available" if rule.helicopter_available else "ground only"
            for s in rule.strategies:
                tr = "–" if s.transfer_drive_min is None else f"{s.transfer_drive_min:.1f} ({s.transfer_mode})"
                first = f"{s.first_hospital_id} ({s.transport_mode})"
                if s.thrombectomy_hospital_id != s.first_hospital_id:
                    first += f" → {s.thrombectomy_hospital_id}"
                mark_r = "**✔**" if rule.recommended == s.key else ""
                mark_e = "**✔**" if exp.recommended == s.key else ""
                print(f"| {label} | {s.key} | {first} | {s.drive_to_first_min:.1f} | {tr} | {fmt(s.needle_min)} | "
                      f"{s.groin_min:.1f} | {fmt(s.onset_to_groin_min)} | {fmt(s.expected_treatment_min)} | {mark_r} | {mark_e} |")
        for heli in helicopter_options:
            d = decide_for_scenario(row, p, "rule", helicopter=heli)
            print(f"\nRule-mode explanation ({'helicopter' if d.helicopter_available else 'ground'}):")
            for i, e in enumerate(d.explanation, 1):
                print(f"{i}. {e}")


def main() -> int:
    rows = load_handout_scenarios()
    show = [r for r in rows if r.showcase]
    print("## SHOW-01..08 summary\n")
    summary(show)
    print("\n## SHOW-01..08 numbers (rule mode; minutes from leaving the scene)\n")
    numbers(show)
    for r in show[:2]:
        print(f"\n## {r.case_id}: {r.title}\n")
        detail(r, [None, False] if r.helicopter_available else [None])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
