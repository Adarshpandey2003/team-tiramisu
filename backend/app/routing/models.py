"""CONTRACT — routing models. Mirrored in frontend/src/api/types.ts. Change both together.

All *_min values in a StrategyResult are minutes FROM THE DECISION POINT (`t0`):
  phase="scene"    -> t0 = ambulance leaves the scene now
  phase="dispatch" -> t0 = now (call); response_to_scene + on_scene are added to every time
If `lkw_minutes_ago` is given, `onset_to_*` fields add it, giving time since last-known-well.
"""
from typing import Literal

from pydantic import BaseModel, Field

StrategyKey = Literal["drip_and_ship", "mothership"]


class Hospital(BaseModel):
    id: str                        # short stable id, e.g. "UKMD"
    name: str
    city: str
    state: str                     # "ST" (Sachsen-Anhalt), "NI", "SN", "BB", "TH"...
    lat: float
    lng: float
    stroke_unit: bool              # can give thrombolysis
    thrombectomy: bool             # can do mechanical thrombectomy (EVT)
    level: str                     # "comprehensive" | "supraregional" | "regional" | "telestroke"
    verified: bool = False         # checked against the DSG directory / organisers' list
    source: str | None = None


class DecideRequest(BaseModel):
    lat: float
    lng: float
    race: int | None = Field(default=None, ge=0, le=9)
    lkw_minutes_ago: float | None = None   # minutes since last-known-well at the decision point
    anticoagulants: bool | None = None
    phase: Literal["dispatch", "scene"] = "scene"
    include_geometry: bool = False         # add route polylines (public OSRM, straight-line fallback)


class StrategyResult(BaseModel):
    key: StrategyKey
    label: str                              # "Drip-and-ship via Stendal" ...
    first_hospital_id: str                  # where the ambulance drives
    thrombectomy_hospital_id: str           # where EVT happens
    drive_to_first_min: float
    transfer_drive_min: float | None = None # SU -> TC secondary transport (drip-and-ship only)
    needle_min: float | None                # time to thrombolysis; None if lysis not possible
    groin_min: float                        # time to thrombectomy groin puncture
    onset_to_needle_min: float | None = None
    onset_to_groin_min: float | None = None
    geometry: dict | None = None            # GeoJSON FeatureCollection of the legs (if requested)


class Decision(BaseModel):
    recommended: StrategyKey
    recommended_hospital_id: str            # where the ambulance should drive
    lvo_suspected: bool                     # race >= threshold
    lysis_possible: bool                    # inside window and not anticoagulated (unknown -> True)
    nearest_stroke_unit_id: str
    nearest_thrombectomy_id: str
    strategies: list[StrategyResult]        # always both: [drip_and_ship, mothership]
    baseline_hospital_id: str               # "always nearest stroke unit" rule of thumb
    minutes_saved_groin: float              # baseline groin - recommended groin (>= 0 means faster EVT)
    minutes_saved_needle: float             # baseline needle - recommended needle (negative = lysis later)
    explanation: list[str]                  # human-readable "why", English
    constants_version: str                  # hash/date of time_constants.yaml used
    routing_provider: str


class RegionCell(BaseModel):
    lat: float
    lng: float
    best: StrategyKey
    minutes_saved_groin: float
    needle_delay_min: float
    nearest_su_id: str
    nearest_tc_id: str
