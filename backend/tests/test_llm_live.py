"""Live smoke test against the LLM configured in backend/.env (default: Ollama medgemma2:e4b). Skipped unless RUN_LIVE=1.

    RUN_LIVE=1 .venv/Scripts/python -m pytest -q tests/test_llm_live.py
Uses a synthetic transcript only.
"""
import os

import pytest

from app.llm.factory import build_provider
from app.settings import get_settings
from app.triage.extractor import extract

pytestmark = pytest.mark.skipif(os.environ.get("RUN_LIVE") != "1", reason="live LLM test; set RUN_LIVE=1")

TRANSCRIPT = (
    "Dispatcher: Emergency 112, where exactly is the emergency?\n"
    "Caller: Breite Strasse 40 in Wernigerode. My wife, 70 years old, the right corner of her mouth is drooping "
    "and she can't lift her right arm.\n"
    "Dispatcher: Since when?\n"
    "Caller: For 20 minutes, I saw it happen. She takes Xarelto."
)


@pytest.fixture
def llm():
    name = get_settings().llm_provider
    if name == "mock":
        pytest.skip("LLM_PROVIDER=mock; configure ollama or vllm in backend/.env")
    return build_provider(name)


async def test_live_health_probe(llm):
    h = await llm.health(probe=True)
    assert h["ok"] is True, h["error"]
    assert h["provider"] == llm.name and h["latency_ms"] > 0


async def test_live_extract(llm):
    res = await extract(TRANSCRIPT, llm, "2026-12-03T13:30:00Z", fallback=False)
    ex = res.extraction
    assert res.provider == llm.name
    assert ex.stroke_signs.face is True and ex.stroke_signs.arm is True
    assert ex.age == 70 and ex.anticoagulants is True
    assert "Wernigerode" in (ex.location_text or "")
    assert res.lkw_iso == "2026-12-03T13:10:00Z"
    assert res.fast_positive is True
    assert res.latency_ms < 120_000  # local inference
