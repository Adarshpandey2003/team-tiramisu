"""Time profiles for the decision engine, loaded from data/time_profiles.yaml.

The YAML has a `common` block and named `profiles` ("target", "realistic") taken from the challenge
handout (data/handouts/time-targets.json). A profile = common values overlaid with the profile block.
The active profile is settings.time_profile (TIME_PROFILE, default "realistic"); DecideRequest.profile
overrides it per request.

`constants_version` = "<profile>:<sha256(file bytes)[:12]>", so every Decision records which
assumptions produced it.
"""
from __future__ import annotations

import hashlib
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field

from app.settings import settings

ProfileName = Literal["target", "realistic"]
PROFILES: tuple[str, ...] = ("target", "realistic")


class TimeConstants(BaseModel):
    """All values are minutes unless noted. Defaults = the "realistic" profile of time_profiles.yaml."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    profile: str = "realistic"
    response_to_scene_min: float = 15
    on_scene_min: float = 20
    door_to_needle_min: float = 30
    door_to_groin_direct_min: float = 90
    door_to_groin_transfer_min: float = 45
    door_in_door_out_min: float = 120
    transfer_overhead_min: float = 0          # included in DIDO; kept for sensitivity runs only
    ambulance_speed_factor: float = Field(default=0.85, gt=0)   # multiplies OSRM drive times (blue lights)
    max_needle_delay_min: float = 30
    lysis_window_min: float = 270
    thrombectomy_window_min: float = 1440
    thrombectomy_simple_window_min: float = 360
    race_lvo_threshold: int = 5
    # helicopter (air leg = liftoff + km / cruise + landing)
    helicopter_cruise_kmh: float = Field(default=220, gt=0)
    helicopter_dispatch_and_liftoff_min: float = 10
    helicopter_landing_to_door_min: float = 5
    helicopter_min_gain_min: float = Field(default=10, ge=0)   # use air only if >= this much faster than road
    # RACE -> p(LVO) mapping inputs (see app/routing/lvo.py)
    lvo_sensitivity: float = Field(default=0.84, gt=0, lt=1)
    lvo_specificity: float = Field(default=0.73, gt=0, lt=1)
    lvo_prevalence: float = Field(default=0.25, gt=0, lt=1)


# Built-in copies of the YAML profiles, used only when the file is missing.
BUILTIN_PROFILES: dict[str, dict] = {
    "target": dict(profile="target", response_to_scene_min=10, on_scene_min=15, door_to_groin_direct_min=60,
                   door_to_groin_transfer_min=30, door_in_door_out_min=60),
    "realistic": dict(profile="realistic"),
}


def _hash_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


def _resolve(data: dict, profile: str) -> dict:
    if "profiles" not in data:                       # legacy flat file = one profile
        return {**data, "profile": profile}
    profiles = data.get("profiles") or {}
    if profile not in profiles:
        raise ValueError(f"unknown time profile {profile!r} (have {sorted(profiles)})")
    return {**(data.get("common") or {}), **(profiles[profile] or {}), "profile": profile}


@lru_cache(maxsize=16)
def _load(path_str: str, profile: str) -> tuple[TimeConstants, str]:
    path = Path(path_str)
    if not path.exists():
        if profile not in BUILTIN_PROFILES:
            raise ValueError(f"unknown time profile {profile!r}")
        return TimeConstants(**BUILTIN_PROFILES[profile]), "defaults"
    raw = path.read_bytes()
    data = yaml.safe_load(raw.decode("utf-8")) or {}
    return TimeConstants(**_resolve(data, profile)), f"{profile}:{_hash_bytes(raw)}"


def load_time_constants(path: Path | None = None, profile: str | None = None) -> tuple[TimeConstants, str]:
    """Return (constants, constants_version) for a profile (default settings.time_profile). Cached."""
    return _load(str(path or settings.time_profiles_file), profile or settings.time_profile)


def get_time_constants(profile: str | None = None) -> TimeConstants:
    return load_time_constants(profile=profile)[0]


def constants_version(profile: str | None = None) -> str:
    return load_time_constants(profile=profile)[1]


def reload_time_constants() -> None:
    """Drop the cache (e.g. after editing the YAML while the server runs)."""
    _load.cache_clear()
