"""POST /api/triage/extract, GET /api/llm/health, POST /api/llm/provider (TestClient, MockProvider, no network)
plus the extractor pipeline (fallback on LLM failure, trimming, malformed client clock)."""
from __future__ import annotations

import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import llm as llm_api
from app.api import triage as triage_api
from app.llm import factory
from app.llm.base import LLMUnavailableError, health_dict
from app.llm.mock import FIXTURES_DIR, MockProvider
from app.triage import extractor
from app.triage.schema import ExtractResponse, TriageExtraction

NOW = "2026-12-03T13:30:00Z"


class CountingProvider:
    """Records calls; answers with a fixed extraction."""

    name, model, is_local = "fake", "fake-1", False

    def __init__(self, extraction: TriageExtraction | None = None, fail: bool = False) -> None:
        self.extraction = extraction or TriageExtraction()
        self.fail = fail
        self.health_calls: list[bool] = []
        self.users: list[str] = []

    async def complete_json(self, system, user, schema):
        self.users.append(user)
        if self.fail:
            raise LLMUnavailableError("fake: down")
        return self.extraction

    async def health(self, probe: bool = False) -> dict:
        self.health_calls.append(probe)
        return health_dict(self, True, 5)


@pytest.fixture
def app():
    # Only this slice's routers (same prefixes as app.main) so tests don't depend on other slices.
    a = FastAPI()
    a.include_router(llm_api.router, prefix="/api/llm")
    a.include_router(triage_api.router, prefix="/api/triage")
    factory.set_provider("mock")
    llm_api._cache.clear()
    yield a
    factory.reset_provider()
    llm_api._cache.clear()


@pytest.fixture
def client(app):
    return TestClient(app)


# ------------------------------------------------------------------------------------------ /api/triage/extract
def test_extract_with_mock_provider(client):
    transcript = (
        "Dispatcher: Where exactly is the emergency?\nCaller: Burgstrasse 12 in Salzwedel. My husband is 74.\n"
        "Dispatcher: What happened?\nCaller: He can't lift his left arm anymore and his speech is slurred. "
        "At 2 pm he was still normal, I was sitting right next to him."
    )
    r = client.post("/api/triage/extract", json={"transcript": transcript, "now_iso": NOW})
    assert r.status_code == 200
    body = ExtractResponse.model_validate(r.json())
    assert (body.provider, body.model, body.is_local) == ("mock", "keyword-extractor-v1", True)
    assert body.extraction.location_text == "Burgstrasse 12, Salzwedel"
    assert body.extraction.stroke_signs.arm is True and body.extraction.stroke_signs.speech is True
    assert body.lkw_iso == "2026-12-03T13:00:00Z"
    assert body.fast_positive is True
    assert [i.field for i in body.ask_next] == ["stroke_signs.face", "anticoagulants"]
    assert body.latency_ms >= 0


def test_extract_recorded_fixture_end_to_end(client):
    fx = json.loads((FIXTURES_DIR / "extractions" / "demo_salzwedel_lvo.json").read_text(encoding="utf-8"))
    r = client.post("/api/triage/extract", json={"transcript": fx["transcript"], "now_iso": NOW})
    body = r.json()
    assert body["extraction"]["stroke_signs"]["gaze"] is True
    assert body["lkw_iso"] == "2026-12-03T12:30:00Z"   # "about an hour ago"
    assert body["ask_next"] == []
    assert body["fast_positive"] is True


def test_extract_early_call_asks_location_first(client):
    fx = json.loads((FIXTURES_DIR / "extractions" / "demo_partial_first_seconds.json").read_text(encoding="utf-8"))
    body = client.post("/api/triage/extract", json={"transcript": fx["transcript"], "now_iso": NOW}).json()
    assert body["ask_next"][0]["field"] == "location_text"
    assert body["ask_next"][0]["question"] == fx["extraction"]["suggested_next_question"]  # LLM phrasing, same field
    assert body["ask_next"][1]["field"] == "last_known_well"


def test_extract_empty_transcript_and_missing_now(client):
    body = client.post("/api/triage/extract", json={"transcript": "   "}).json()
    assert body["extraction"] == TriageExtraction().model_dump()
    assert body["ask_next"][0]["field"] == "location_text"
    assert body["fast_positive"] is False


def test_extract_validation_error(client):
    assert client.post("/api/triage/extract", json={}).status_code == 422


def test_extract_uses_injected_provider(app, client):
    fake = CountingProvider(TriageExtraction(location_text="Am Markt 3, Gardelegen", last_known_well="14:10",
                                             suggested_next_question="Did anyone see it start?"))
    app.dependency_overrides[factory.get_provider] = lambda: fake
    body = client.post("/api/triage/extract", json={"transcript": "Caller: Help", "now_iso": NOW}).json()
    assert body["provider"] == "fake" and body["model"] == "fake-1" and body["is_local"] is False
    assert body["lkw_iso"] == "2026-12-03T13:10:00Z"
    assert body["ask_next"][0] == {"field": "onset_witnessed", "question": "Did anyone see it start?",
                                   "priority": 1}
    assert '"""\nCaller: Help\n"""' in fake.users[0]   # transcript wrapped as the prompt file specifies


# ------------------------------------------------------------------------------------------ extractor pipeline
async def test_llm_failure_falls_back_to_keyword_extractor():
    res = await extractor.extract("Caller: Her speech is slurred, Am Markt 3 in Gardelegen.", CountingProvider(fail=True), NOW)
    assert res.provider == "mock" and "fallback: fake" in res.model and res.is_local is True
    assert res.extraction.stroke_signs.speech is True


async def test_llm_failure_without_fallback_raises():
    with pytest.raises(LLMUnavailableError):
        await extractor.extract("Caller: Help", CountingProvider(fail=True), NOW, fallback=False)


async def test_long_transcript_keeps_tail():
    fake = CountingProvider()
    await extractor.extract("A" * 20_000 + " END", fake, NOW)
    assert "END" in fake.users[0] and len(fake.users[0]) < extractor.MAX_TRANSCRIPT_CHARS + 500


async def test_malformed_now_iso_uses_server_clock():
    res = await extractor.extract("x", CountingProvider(TriageExtraction(last_known_well="10 minutes ago")), "yesterday")
    assert res.lkw_iso is not None


def test_prompt_is_loaded_from_file_with_schema_and_json_word():
    system, user = extractor.build_messages("TRANSCRIPT")
    assert "json" in system.lower() and '"stroke_signs"' in system and "{{schema}}" not in system
    assert "TRANSCRIPT" in user and "{{transcript}}" not in user


# ------------------------------------------------------------------------------------------ /api/llm
def test_health_mock(client):
    r = client.get("/api/llm/health")
    assert r.status_code == 200
    assert r.json() == {"provider": "mock", "model": "keyword-extractor-v1", "is_local": True, "ok": True,
                        "latency_ms": 0, "error": None}


def test_health_is_cached_and_probe_bypasses(app, client):
    fake = CountingProvider()
    app.dependency_overrides[factory.get_provider] = lambda: fake
    client.get("/api/llm/health")
    client.get("/api/llm/health")
    assert fake.health_calls == [False]
    client.get("/api/llm/health?probe=1")
    assert fake.health_calls == [False, True]


def test_health_cache_expires(app, client, monkeypatch):
    fake = CountingProvider()
    app.dependency_overrides[factory.get_provider] = lambda: fake
    t = [1000.0]
    monkeypatch.setattr(llm_api.time, "monotonic", lambda: t[0])
    client.get("/api/llm/health")
    t[0] += llm_api.HEALTH_TTL_S + 1
    client.get("/api/llm/health")
    assert fake.health_calls == [False, False]


def test_switch_provider(client, monkeypatch):
    async def fake_health(self, probe=False):   # no network: pretend Ollama is down
        return health_dict(self, False, 3, "APIConnectionError")

    monkeypatch.setattr("app.llm.openai_compat.OpenAICompatProvider.health", fake_health)
    r = client.post("/api/llm/provider", json={"provider": "ollama"})
    assert r.status_code == 200
    assert r.json()["provider"] == "ollama" and r.json()["is_local"] is True and r.json()["ok"] is False
    assert client.get("/api/llm/health").json()["model"] == factory.get_provider().model

    r = client.post("/api/llm/provider", json={"provider": "mock"})
    assert r.json()["provider"] == "mock" and r.json()["ok"] is True
    assert isinstance(factory.get_provider(), MockProvider)


def test_switch_provider_rejects_unknown_and_unconfigured(client, monkeypatch):
    assert client.post("/api/llm/provider", json={"provider": "gpt"}).status_code == 422
    from app.settings import Settings
    monkeypatch.setattr(factory, "get_settings", lambda: Settings(_env_file=None, llm_provider="mock"))
    r = client.post("/api/llm/provider", json={"provider": "vllm"})
    assert r.status_code == 400 and "vllm" in r.json()["detail"]
    assert factory.get_provider().name == "mock"   # unchanged
