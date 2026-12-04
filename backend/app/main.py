"""FastAPI entrypoint. Every router module below exposes `router = APIRouter()`.

Run (from backend/):  .venv\\Scripts\\python -m uvicorn app.main:app --reload --reload-dir app --port 8000
"""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import cases, geo, health, hospitals, llm, prealerts, region, routing, stt, triage, ws
from app.settings import settings
from app.stt.whisper_local import service as stt_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")



@asynccontextmanager
async def lifespan(_app: FastAPI):
    stt_service.warm_in_background()   # local Whisper: load/download in a daemon thread, never blocks startup
    yield


app = FastAPI(title="Time Is Brain API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, prefix="/api", tags=["health"])
app.include_router(llm.router, prefix="/api/llm", tags=["llm"])
app.include_router(hospitals.router, prefix="/api/hospitals", tags=["hospitals"])
app.include_router(routing.router, prefix="/api/routing", tags=["routing"])
app.include_router(region.router, prefix="/api/region", tags=["region"])
app.include_router(region.scenarios_router, prefix="/api/scenarios", tags=["scenarios"])
app.include_router(triage.router, prefix="/api/triage", tags=["triage"])
app.include_router(cases.router, prefix="/api/cases", tags=["cases"])
app.include_router(prealerts.router, prefix="/api/prealerts", tags=["privacy"])
app.include_router(geo.router, prefix="/api/geo", tags=["geo"])
app.include_router(stt.router, prefix="/api/stt", tags=["stt"])
app.include_router(ws.router, tags=["realtime"])
