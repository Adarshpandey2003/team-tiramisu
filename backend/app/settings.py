"""Central settings, read from backend/.env (pydantic-settings). Import `settings` everywhere."""
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"
KEYS_DIR = BACKEND_DIR / "keys"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    # LLM (OpenAI-compatible, plug-and-play)
    llm_provider: Literal["deepseek", "ollama", "vllm", "mock"] = "mock"
    llm_base_url: str = "https://api.deepseek.com"
    llm_model: str = "deepseek-v4-pro"
    llm_api_key: str = ""
    llm_json_mode: Literal["json_schema", "json_object", "none"] = "json_object"
    llm_timeout_s: float = 30
    llm_is_local: bool = False

    # Routing
    routing_provider: Literal["matrix", "haversine", "osrm_public"] = "matrix"
    osrm_public_url: str = "https://router.project-osrm.org"
    time_profiles_file: Path = DATA_DIR / "time_profiles.yaml"
    time_profile: Literal["target", "realistic"] = "realistic"   # default profile (DecideRequest.profile overrides)
    decision_mode: Literal["rule", "expected"] = "rule"           # default mode (DecideRequest.decision_mode overrides)
    # Cross-border hospitals (Lüneburg, Uelzen, Braunschweig, Leipzig x2, Jena, Gera, Potsdam, Neuruppin,
    # Nordhausen) from data/hospitals_extension.json. Not in the challenge handout -> off by default.
    include_extension_hospitals: bool = False

    # Privacy / relay
    relay_store: Literal["memory", "supabase"] = "memory"
    prealert_ttl_min: int = 240

    # Geocoding (app/geo): online = Photon -> Nominatim + offline gazetteer; offline = gazetteer only (town precision)
    geocoder: Literal["online", "offline"] = "online"

    # Speech-to-text (app/stt): local faster-whisper on the dispatch PC; audio never leaves the machine
    stt_enabled: bool = True
    stt_language: str = "en"                      # en | de | auto (default for /api/stt/transcribe)
    whisper_model: str = "large-v3-turbo"         # faster-whisper name or local CTranslate2 model dir
    whisper_device: Literal["auto", "cuda", "cpu"] = "auto"
    whisper_compute_type: str = "auto"            # auto = int8_float16 on cuda, int8 on cpu
    whisper_beam_size: int = 1
    whisper_preload: bool = True                  # warm the model in a background thread at startup

    cors_origins: str = "http://localhost:5173"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
