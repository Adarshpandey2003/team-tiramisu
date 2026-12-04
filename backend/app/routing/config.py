"""Time constants for the decision engine, loaded from data/time_constants.yaml.

The YAML is the single place to change clinical/logistic assumptions; no code change needed.
`constants_version` is a short SHA-256 of the file bytes so every Decision records which
assumptions produced it.
"""
from __future__ import annotations

import hashlib
from functools import lru_cache
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field

from app.settings import settings


class TimeConstants(BaseModel):
    """All values are minutes unless noted. Defaults mirror PLAN.md §6."""

    model_config = ConfigDict(extra="ignore", frozen=True)

    response_to_scene_min: float = 12
    on_scene_min: float = 20
    door_to_needle_min: float = 30
    door_to_groin_direct_min: float = 60
    door_to_groin_transfer_min: float = 45
    door_in_door_out_min: float = 90
    transfer_overhead_min: float = 15
    ambulance_speed_factor: float = Field(default=1.0, gt=0)   # multiplies drive times
    max_needle_delay_min: float = 30
    lysis_window_min: float = 270
    thrombectomy_window_min: float = 1440
    thrombectomy_simple_window_min: float = 360
    race_lvo_threshold: int = 5


def _hash_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


@lru_cache(maxsize=8)
def _load(path_str: str) -> tuple[TimeConstants, str]:
    path = Path(path_str)
    if not path.exists():
        return TimeConstants(), "defaults"
    raw = path.read_bytes()
    data = yaml.safe_load(raw.decode("utf-8")) or {}
    return TimeConstants(**data), _hash_bytes(raw)


def load_time_constants(path: Path | None = None) -> tuple[TimeConstants, str]:
    """Return (constants, constants_version). Cached per file path."""
    return _load(str(path or settings.time_constants_file))


def get_time_constants() -> TimeConstants:
    return load_time_constants()[0]


def constants_version() -> str:
    return load_time_constants()[1]


def reload_time_constants() -> None:
    """Drop the cache (e.g. after editing the YAML while the server runs)."""
    _load.cache_clear()
