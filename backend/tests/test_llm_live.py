"""Live smoke test against the configured DeepSeek endpoint. Skipped unless RUN_LIVE=1 (needs LLM_API_KEY in .env).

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
def deepseek():
    if not get_settings().llm_api_key:
        pytest.skip("no LLM_API_KEY configured")
    return build_provider("deepseek")


async def test_deepseek_health_probe(deepseek):
    h = await deepseek.health(probe=True)
    assert h["ok"] is True, h["error"]
    assert h["provider"] == "deepseek" and h["latency_ms"] > 0


async def test_deepseek_extract(deepseek):
    res = await extract(TRANSCRIPT, deepseek, "2026-12-03T13:30:00Z", fallback=False)
    ex = res.extraction
    assert res.provider == "deepseek"
    assert ex.stroke_signs.face is True and ex.stroke_signs.arm is True
    assert ex.age == 70 and ex.anticoagulants is True
    assert "Wernigerode" in (ex.location_text or "")
    assert res.lkw_iso == "2026-12-03T13:10:00Z"
    assert res.fast_positive is True
    assert res.latency_ms < 30_000
