from datetime import datetime, timezone

from fastapi import APIRouter

from app.settings import settings

router = APIRouter()


@router.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "time": datetime.now(timezone.utc).isoformat(),
        "llm_provider": settings.llm_provider,
        "routing_provider": settings.routing_provider,
        "relay_store": settings.relay_store,
    }
