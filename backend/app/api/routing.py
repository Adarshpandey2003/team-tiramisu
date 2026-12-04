"""Routing decision + route polylines."""
from fastapi import APIRouter, HTTPException, Query

from app.routing import service
from app.routing.engine import NoHospitalReachable
from app.routing.models import Decision, DecideRequest
from app.routing.osrm_public import leg_feature
from app.routing.provider import get_provider
from app.settings import settings

router = APIRouter()


@router.post("/decide", response_model=Decision)
def decide(req: DecideRequest) -> Decision:
    try:
        return service.decide(req)
    except NoHospitalReachable as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@router.get("/geometry")
def geometry(
    to: str = Query(..., description="target hospital id"),
    from_lat: float | None = Query(None, ge=-90, le=90),
    from_lng: float | None = Query(None, ge=-180, le=180),
    from_hospital: str | None = None,
) -> dict:
    """GeoJSON Feature<LineString> {source: "osrm"|"straight", duration_min, distance_km}."""
    target = service.get_hospital(to)
    if target is None:
        raise HTTPException(status_code=404, detail=f"unknown hospital {to!r}")
    provider = get_provider(settings.routing_provider)
    if from_hospital is not None:
        src = service.get_hospital(from_hospital)
        if src is None:
            raise HTTPException(status_code=404, detail=f"unknown hospital {from_hospital!r}")
        origin = (src.lat, src.lng)
        fallback_s = provider.transfer(src.id, target.id)
    elif from_lat is not None and from_lng is not None:
        origin = (from_lat, from_lng)
        fallback_s = provider.durations_to_hospitals(from_lat, from_lng).get(target.id)
    else:
        raise HTTPException(status_code=422, detail="give from_lat & from_lng, or from_hospital")
    return leg_feature(origin, (target.lat, target.lng), fallback_s)
