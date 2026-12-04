"""Region view: heatmap grid + challenge-handout scenarios (no ground truth is ever exposed)."""
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.routing.engine import NoHospitalReachable
from app.routing.grid import region_grid
from app.routing.models import Decision
from app.routing.scenarios import (HandoutScenario, decide_for_scenario, get_handout_scenario,
                                   load_handout_scenarios, scene_lkw_minutes)

router = APIRouter()
scenarios_router = APIRouter()      # mounted at /api/scenarios

Profile = Literal["target", "realistic"]


class Scenario(BaseModel):
    # original contract (frontend Scenario type)
    id: str
    name: str
    description: str
    lat: float
    lng: float
    race: int
    lkw_minutes_ago: float              # at the scene decision point: LKW->call + response + on_scene(profile)
    anticoagulants: bool | None = None  # not in the handout -> always null (unknown)
    # --- optional, additive (handout scenarios.csv) ---
    showcase: bool = False
    helicopter_available: bool | None = None
    daylight: bool | None = None
    weather: str | None = None
    response_min: float | None = None   # call -> ambulance on scene
    call_time: str | None = None        # local time of the call (HH:MM, a December day)
    onset_known: bool | None = None     # False = wake-up / unwitnessed (windows from LKW)
    onset_to_call_min: float | None = None
    lkw_to_call_min: float | None = None
    race_items: dict[str, int] | None = None   # {facial, arm, leg, gaze, aphasia, agnosia}
    weak_side: str | None = None
    nearest_town: str | None = None
    phase: Literal["scene"] = "scene"   # lkw_minutes_ago refers to the scene decision point
    time_profile: str | None = None     # profile whose on_scene time is in lkw_minutes_ago


def to_scenario(row: HandoutScenario, profile: str | None = None) -> Scenario:
    from app.routing.config import load_time_constants

    c, _ = load_time_constants(profile=profile)
    town = row.nearest_town or "Saxony-Anhalt"
    name = f"{row.case_id}: {row.title}" if row.title else f"{row.case_id}: {town}"
    desc = row.story or (f"Synthetic case near {town}, RACE {row.race_score}, "
                         f"{'onset' if row.onset_known else 'last known well'} {row.last_known_well_to_call_min:.0f} min "
                         f"before the call.")
    return Scenario(
        id=row.case_id, name=name, description=desc, lat=row.lat, lng=row.lng, race=row.race_score,
        lkw_minutes_ago=round(scene_lkw_minutes(row, profile), 1), anticoagulants=None,
        showcase=row.showcase, helicopter_available=row.helicopter_available, daylight=row.daylight,
        weather=row.weather, response_min=row.ambulance_response_min, call_time=row.call_time,
        onset_known=row.onset_known, onset_to_call_min=row.onset_to_call_min,
        lkw_to_call_min=row.last_known_well_to_call_min, race_items=row.race_items, weak_side=row.weak_side,
        nearest_town=row.nearest_town, time_profile=c.profile,
    )


def _list(all_cases: bool, profile: str | None) -> list[Scenario]:
    rows = load_handout_scenarios()
    rows = sorted(rows, key=lambda r: (not r.showcase, r.case_id))      # SHOW-01..08 first
    return [to_scenario(r, profile) for r in rows if all_cases or r.showcase]


@router.get("/scenarios", response_model=list[Scenario])
def scenarios(
    all: bool = Query(False, description="true/1 = all 208 handout cases, default = the 8 SHOW cases"),
    profile: Profile | None = None,
) -> list[Scenario]:
    return _list(all, profile)


@router.get("/grid")
def grid(
    race: int | None = Query(7, ge=0, le=9),
    lkw_minutes_ago: float | None = Query(None, ge=0),
    anticoagulants: bool | None = None,
    profile: Profile | None = None,
) -> dict:
    """GeoJSON FeatureCollection<Point, RegionCellProps> + top-level cell_size_deg (lat step)."""
    lkw = None if lkw_minutes_ago is None else round(lkw_minutes_ago)   # bounded cache keys
    return region_grid(race, lkw, anticoagulants, profile)


# ------------------------------------------------------------------ /api/scenarios (all 208 handout cases)

@scenarios_router.get("", response_model=list[Scenario])
def list_all_scenarios(
    showcase: bool | None = Query(None, description="true = only SHOW cases, false = only SYN cases"),
    profile: Profile | None = None,
) -> list[Scenario]:
    out = _list(True, profile)
    return out if showcase is None else [s for s in out if s.showcase == showcase]


@scenarios_router.get("/{case_id}", response_model=Scenario)
def get_scenario(case_id: str, profile: Profile | None = None) -> Scenario:
    row = get_handout_scenario(case_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"unknown scenario {case_id!r}")
    return to_scenario(row, profile)


@scenarios_router.get("/{case_id}/decision", response_model=Decision)
def scenario_decision(
    case_id: str,
    profile: Profile | None = None,
    mode: Literal["rule", "expected"] | None = None,
    helicopter: bool = Query(True, description="false = ignore the case's helicopter availability"),
) -> Decision:
    """Engine decision for one handout case at the scene decision point (no ground truth involved)."""
    row = get_handout_scenario(case_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"unknown scenario {case_id!r}")
    try:
        return decide_for_scenario(row, profile=profile, mode=mode, helicopter=None if helicopter else False)
    except NoHospitalReachable as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
