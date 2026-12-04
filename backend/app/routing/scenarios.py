"""Challenge handout cases (data/handouts/scenarios.csv) -> engine inputs. No ground truth here.

`ground-truth.csv` (CT outcome) is deliberately never read by this module or anything in app/routing:
it may only be used by an evaluation script to SCORE decisions made from the fields below.

Per-case mapping (documented in docs/api-contract.md):
  phase="scene" (default): the decision is taken when the ambulance leaves the scene, so
      lkw_minutes_ago = last_known_well_to_call_min + ambulance_response_min + on_scene_min(profile)
  phase="dispatch": the decision point is the emergency call,
      lkw_minutes_ago = last_known_well_to_call_min, response_min = ambulance_response_min
      (the engine adds response + on_scene itself). Both phases give the same onset-to-treatment times.
  Windows always use the last-known-well (== onset when onset_known; wake-up/unwitnessed otherwise).
  anticoagulants: unknown (None) - the handout has no such field; thrombolysis contraindications are only in the
  ground truth, so the engine assumes lysis is possible unless the window is closed.
  helicopter_available: from the case (daylight, no fog/snow, free), can be forced off for comparisons.

Typical use for an evaluation over all 208 cases:
    from app.routing.scenarios import load_handout_scenarios, decide_for_scenario
    for row in load_handout_scenarios():
        d = decide_for_scenario(row, profile="realistic", mode="expected")
"""
from __future__ import annotations

import csv
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from app.routing.config import load_time_constants
from app.routing.models import Decision, DecideRequest
from app.settings import DATA_DIR

HANDOUT_DIR = DATA_DIR / "handouts"
SCENARIOS_FILE = HANDOUT_DIR / "scenarios.csv"


class HandoutScenario(BaseModel):
    """One row of scenarios.csv (what the crew knows on scene). Field names as in the handout."""
    case_id: str
    showcase: bool
    title: str | None = None
    lat: float
    lng: float
    nearest_town: str | None = None
    km_to_town_centre: float | None = None
    call_time: str | None = None
    daylight: bool
    weather: str | None = None
    helicopter_available: bool
    onset_known: bool
    onset_to_call_min: float | None = None
    last_known_well_to_call_min: float
    ambulance_response_min: float
    race_facial: int
    race_arm: int
    race_leg: int
    race_gaze: int
    race_aphasia: int
    race_agnosia: int
    race_score: int
    weak_side: Literal["left", "right"] | None = None
    story: str | None = None
    nearest_center: str | None = None
    nearest_center_km: float | None = None
    nearest_hub: str | None = None
    nearest_hub_km: float | None = None

    @property
    def race_items(self) -> dict[str, int]:
        return {"facial": self.race_facial, "arm": self.race_arm, "leg": self.race_leg, "gaze": self.race_gaze,
                "aphasia": self.race_aphasia, "agnosia": self.race_agnosia}


def _clean(row: dict[str, str]) -> dict[str, object]:
    out: dict[str, object] = {}
    for k, v in row.items():
        v = (v or "").strip()
        if v == "":
            out[k] = None
        elif v in ("true", "false"):
            out[k] = v == "true"
        else:
            out[k] = v
    return out


def load_handout_scenarios(path: Path = SCENARIOS_FILE) -> tuple[HandoutScenario, ...]:
    """All 208 cases in file order (SHOW-01..08 first, then SYN-001..200)."""
    return _load(str(path))


@lru_cache(maxsize=2)
def _load(path_str: str) -> tuple[HandoutScenario, ...]:
    path = Path(path_str)
    if "ground-truth" in path.name:
        raise ValueError("routing must never read the ground truth")
    if not path.exists():
        return ()
    with path.open(encoding="utf-8", newline="") as f:
        return tuple(HandoutScenario(**_clean(r)) for r in csv.DictReader(f))


def get_handout_scenario(case_id: str) -> HandoutScenario | None:
    return next((s for s in load_handout_scenarios() if s.case_id == case_id), None)


def scene_lkw_minutes(row: HandoutScenario, profile: str | None = None) -> float:
    """Minutes since last-known-well when the ambulance leaves the scene (scene decision point)."""
    c, _ = load_time_constants(profile=profile)
    return row.last_known_well_to_call_min + row.ambulance_response_min + c.on_scene_min


def decide_request_for_scenario(
    row: HandoutScenario,
    profile: Literal["target", "realistic"] | None = None,
    mode: Literal["rule", "expected"] | None = None,
    phase: Literal["scene", "dispatch"] = "scene",
    helicopter: bool | None = None,
) -> DecideRequest:
    """DecideRequest for one handout case. helicopter=None -> the case's helicopter_available."""
    heli = row.helicopter_available if helicopter is None else (helicopter and row.helicopter_available)
    if phase == "dispatch":
        lkw, response = row.last_known_well_to_call_min, row.ambulance_response_min
    else:
        lkw, response = scene_lkw_minutes(row, profile), None
    return DecideRequest(lat=row.lat, lng=row.lng, race=row.race_score, lkw_minutes_ago=lkw, anticoagulants=None,
                         phase=phase, response_min=response, helicopter_available=heli, profile=profile,
                         decision_mode=mode, onset_known=row.onset_known)


def decide_for_scenario(
    row: HandoutScenario | str,
    profile: Literal["target", "realistic"] | None = "realistic",
    mode: Literal["rule", "expected"] | None = "rule",
    phase: Literal["scene", "dispatch"] = "scene",
    helicopter: bool | None = None,
) -> Decision:
    """Run the engine (active routing provider + hospital set) for one handout case (row or case_id)."""
    from app.routing import service   # late import: service imports the providers

    if isinstance(row, str):
        found = get_handout_scenario(row)
        if found is None:
            raise KeyError(row)
        row = found
    return service.decide(decide_request_for_scenario(row, profile, mode, phase, helicopter))
