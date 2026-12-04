"""CONTRACT — routing models. Mirrored in frontend/src/api/types.ts. Change both together.

All *_min values in a StrategyResult are minutes FROM THE DECISION POINT (`t0`):
  phase="scene"    -> t0 = ambulance leaves the scene now
  phase="dispatch" -> t0 = now (call); response (response_min or profile default) + on_scene are added
If `lkw_minutes_ago` is given, `onset_to_*` fields add it, giving time since last-known-well.
Fields marked "optional, additive" were added for the handout alignment (2026-12-04); older clients ignore them.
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
    level: str                     # "supraregional" | "regional" | "network" (not on DSG list) | "comprehensive"
    verified: bool = False         # True = taken from the official challenge handout (centers.csv)
    source: str | None = None
    # --- optional, additive (handout centers.csv); the frontend may ignore them ---
    short_name: str | None = None
    su_level: str | None = None    # handout value: "supra-regional" | "regional" | "not on DSG list"
    dsg_certified: bool | None = None
    comprehensive_certificate: bool | None = None   # DSG add-on certificate; does NOT mean thrombectomy
    thrombectomy_basis: str | None = None
    monitoring_beds: int | None = None
    verified_note: str | None = None
    extension: bool = False        # True = cross-border extension hospital (data/hospitals_extension.json)


class DecideRequest(BaseModel):
    lat: float
    lng: float
    race: int | None = Field(default=None, ge=0, le=9)
    lkw_minutes_ago: float | None = None   # minutes since last-known-well at the decision point
    anticoagulants: bool | None = None
    phase: Literal["dispatch", "scene"] = "scene"
    include_geometry: bool = False         # add route polylines (public OSRM, straight-line fallback)
    # --- optional, additive ---
    response_min: float | None = Field(default=None, ge=0)   # call -> ambulance on scene (phase="dispatch")
    helicopter_available: bool = False     # consider air transport per leg (daylight, no fog/snow, free)
    profile: Literal["target", "realistic"] | None = None          # time profile; None = settings.time_profile
    decision_mode: Literal["rule", "expected"] | None = None       # None = settings.decision_mode ("rule")
    onset_known: bool | None = None        # False = wake-up / unwitnessed: lkw_minutes_ago is the LKW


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
    # --- optional, additive ---
    transport_mode: Literal["ground", "air"] | None = None   # first leg (drive_to_first_min uses this mode)
    transfer_mode: Literal["ground", "air"] | None = None    # SU -> TC leg (drip-and-ship with transfer only)
    ground_drive_to_first_min: float | None = None           # road time of the first leg, for comparison
    expected_treatment_min: float | None = None              # p_lvo*groin + (1-p_lvo)*needle (needs RACE)
    thrombectomy_window: Literal["standard", "late", "closed"] | None = None   # at groin; None if LKW unknown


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
    constants_version: str                  # "<profile>:<sha256(time_profiles.yaml)[:12]>"
    routing_provider: str
    # --- optional, additive ---
    p_lvo: float | None = None              # LVO probability from RACE (app/routing/lvo.py); None if RACE unknown
    decision_mode: Literal["rule", "expected"] | None = None
    time_profile: str | None = None         # "target" | "realistic"
    helicopter_available: bool | None = None
    recommended_transport_mode: Literal["ground", "air"] | None = None
    flags: list[str] = Field(default_factory=list)   # e.g. "late_window_requires_advanced_imaging"


class RegionCell(BaseModel):
    lat: float
    lng: float
    best: StrategyKey
    minutes_saved_groin: float
    needle_delay_min: float
    nearest_su_id: str
    nearest_tc_id: str
