"""Hospitals and ambulance units (static demo data from backend/data/)."""
from functools import lru_cache

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.routing import service
from app.routing.models import Hospital
from app.routing.provider import load_units

router = APIRouter()


class Unit(BaseModel):
    id: str
    name: str
    base_lat: float
    base_lng: float


@lru_cache(maxsize=1)
def _units() -> tuple[Unit, ...]:
    return tuple(Unit(**u) for u in load_units())


@router.get("", response_model=list[Hospital])
def list_hospitals() -> list[Hospital]:
    return service.list_hospitals()


# NOTE: /units must be declared before /{hospital_id}.
@router.get("/units", response_model=list[Unit])
def list_units() -> list[Unit]:
    return list(_units())


@router.get("/{hospital_id}", response_model=Hospital)
def get_hospital(hospital_id: str) -> Hospital:
    h = service.get_hospital(hospital_id)
    if h is None:
        raise HTTPException(status_code=404, detail=f"unknown hospital {hospital_id!r}")
    return h
