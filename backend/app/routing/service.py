"""CONTRACT — the ONLY routing entrypoints other packages may import.
Owned/implemented by the routing slice. Signatures are fixed; bodies are filled in by that slice.
"""
from app.routing import engine
from app.routing.config import load_time_constants
from app.routing.models import Decision, DecideRequest, Hospital, StrategyResult
from app.routing.osrm_public import leg_feature, straight_line_feature
from app.routing.provider import cached_hospitals, effective_provider_name, get_provider
from app.settings import settings


def list_hospitals() -> list[Hospital]:
    """Active hospitals: data/hospitals.json (+ hospitals_extension.json if INCLUDE_EXTENSION_HOSPITALS)."""
    return list(cached_hospitals())


def get_hospital(hospital_id: str) -> Hospital | None:
    return next((h for h in cached_hospitals() if h.id == hospital_id), None)


def _strategy_geometry(s: StrategyResult, origin: tuple[float, float]) -> dict:
    """FeatureCollection of the legs of one strategy (OSRM polylines, straight-line fallback)."""
    first = get_hospital(s.first_hospital_id)
    feats = []

    def leg(a: tuple[float, float], b: tuple[float, float], minutes: float, mode: str | None) -> dict:
        if mode == "air":       # helicopter: straight line, duration = modelled air leg
            return straight_line_feature(a, b, minutes * 60)
        return leg_feature(a, b, minutes * 60)

    if first is not None:
        f = leg(origin, (first.lat, first.lng), s.drive_to_first_min, s.transport_mode)
        f["properties"].update(leg="to_first", to=first.id, mode=s.transport_mode or "ground")
        feats.append(f)
        tc = get_hospital(s.thrombectomy_hospital_id)
        if tc is not None and tc.id != first.id and s.transfer_drive_min is not None:
            t = leg((first.lat, first.lng), (tc.lat, tc.lng), s.transfer_drive_min, s.transfer_mode)
            t["properties"].update(leg="transfer", to=tc.id, mode=s.transfer_mode or "ground")
            feats.append(t)
    return {"type": "FeatureCollection", "features": feats}


def decide(req: DecideRequest) -> Decision:
    """Deterministic routing decision (no network unless include_geometry=True)."""
    provider = get_provider(settings.routing_provider)
    constants, version = load_time_constants(profile=req.profile)
    durations = provider.durations_to_hospitals(req.lat, req.lng)
    decision = engine.decide(
        durations,
        provider.transfer,
        cached_hospitals(),
        constants,
        race=req.race,
        lkw_minutes_ago=req.lkw_minutes_ago,
        anticoagulants=req.anticoagulants,
        phase=req.phase,
        constants_version=version,
        routing_provider=effective_provider_name(provider),
        response_min=req.response_min,
        origin=(req.lat, req.lng),
        helicopter_available=req.helicopter_available,
        decision_mode=req.decision_mode or settings.decision_mode,
        onset_known=req.onset_known,
    )
    if req.include_geometry:
        origin = (req.lat, req.lng)
        for s in decision.strategies:
            s.geometry = _strategy_geometry(s, origin)
    return decision


def drive_minutes(lat: float, lng: float, hospital_id: str) -> float | None:
    """Ambulance drive time (minutes, speed factor applied) from a point to one hospital with the active
    provider; None if the hospital is unknown or unreachable. Used for pre-alert ETAs to hospitals that are
    not one of the decision's strategies (manual reroute)."""
    if get_hospital(hospital_id) is None:
        return None
    provider = get_provider(settings.routing_provider)
    seconds = provider.durations_to_hospitals(lat, lng).get(hospital_id)
    if seconds is None:
        return None
    constants, _ = load_time_constants()
    return round(seconds / 60.0 * constants.ambulance_speed_factor, 1)
