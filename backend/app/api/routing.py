"""Routing decision + route polylines (+ turn-by-turn steps for the crew app's navigation view)."""
import logging

from fastapi import APIRouter, HTTPException, Query

from app.routing import service
from app.routing.engine import NoHospitalReachable
from app.routing.models import Decision, DecideRequest
from app.routing.osrm_public import leg_feature, leg_feature_with_steps
from app.routing.provider import get_provider
from app.settings import settings

router = APIRouter()


class _RedactGeometryQuery(logging.Filter):
    """GET /api/routing/geometry carries positions (the ambulance's live GPS while navigating) in its query string:
    the uvicorn access log line becomes '/api/routing/geometry?<redacted>'. Positions are never logged or stored."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str) \
                and args[2].startswith("/api/routing/geometry?"):
            record.args = (*args[:2], "/api/routing/geometry?<redacted>", *args[3:])
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactGeometryQuery())


@router.post("/decide", response_model=Decision)
def decide(req: DecideRequest) -> Decision:
    try:
        return service.decide(req)
    except NoHospitalReachable as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@router.get("/geometry")
def geometry(
    to: str | None = Query(None, description="target hospital id (or give to_lat & to_lng)"),
    from_lat: float | None = Query(None, ge=-90, le=90),
    from_lng: float | None = Query(None, ge=-180, le=180),
    from_hospital: str | None = None,
    to_lat: float | None = Query(None, ge=-90, le=90, description="target point (e.g. the incident) instead of `to`"),
    to_lng: float | None = Query(None, ge=-180, le=180),
    steps: bool = Query(False, description="1 = full-resolution polyline + English turn-by-turn steps"),
) -> dict:
    """GeoJSON Feature<LineString> {source: "osrm"|"straight", duration_min, distance_km}.

    With `steps=1` the properties also carry `duration_s, distance_m, steps_available, fallback_reason, steps[]`.
    """
    provider = get_provider(settings.routing_provider)
    target = None
    if to is not None:
        target = service.get_hospital(to)
        if target is None:
            raise HTTPException(status_code=404, detail=f"unknown hospital {to!r}")
        dest = (target.lat, target.lng)
    elif to_lat is not None and to_lng is not None:
        dest = (to_lat, to_lng)
    else:
        raise HTTPException(status_code=422, detail="give to=<hospital id>, or to_lat & to_lng")

    if from_hospital is not None:
        src = service.get_hospital(from_hospital)
        if src is None:
            raise HTTPException(status_code=404, detail=f"unknown hospital {from_hospital!r}")
        origin = (src.lat, src.lng)
        fallback_s = provider.transfer(src.id, target.id) if target is not None else None
    elif from_lat is not None and from_lng is not None:
        origin = (from_lat, from_lng)
        fallback_s = provider.durations_to_hospitals(from_lat, from_lng).get(target.id) if target is not None else None
    else:
        raise HTTPException(status_code=422, detail="give from_lat & from_lng, or from_hospital")
    if steps:
        return leg_feature_with_steps(origin, dest, fallback_s, (target.short_name or target.name) if target is not None else None)
    return leg_feature(origin, dest, fallback_s)
