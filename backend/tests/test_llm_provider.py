"""Provider contract, OpenAI-compatible provider (fake client, no network), MockProvider and factory."""
from __future__ import annotations

import json
import logging
from types import SimpleNamespace

import httpx
import openai
import pytest
from pydantic import BaseModel

from app.llm import factory
from app.llm.base import LLMOutputError, LLMProvider, LLMUnavailableError
from app.llm.mock import MockProvider, keyword_extract
from app.llm.openai_compat import OpenAICompatProvider, drop_disallowed_nulls, parse_json_text
from app.settings import Settings
from app.triage.extractor import build_messages
from app.triage.schema import TriageExtraction

SECRET_TRANSCRIPT = "Caller: Mr Secretname at Secretstrasse 7 is slurring."


class Small(BaseModel):
    ok: bool
    note: str | None = None


# ------------------------------------------------------------------------------------------ fake client
def _resp(content: str | None):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])


def _http_error(cls, status: int):
    req = httpx.Request("POST", "https://llm.invalid/v1/chat/completions")
    return cls("rejected", response=httpx.Response(status, request=req), body=None)


class FakeClient:
    """Mimics the parts of openai.AsyncOpenAI the provider uses. `script` items: str content or Exception."""

    def __init__(self, script: list, models: list[str] | None = None) -> None:
        self.script = list(script)
        self.calls: list[dict] = []
        self.models_ids = models
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))
        self.models = SimpleNamespace(list=self._list)

    async def _create(self, **kwargs):
        self.calls.append(json.loads(json.dumps(kwargs, default=str)))  # snapshot (messages list is mutated)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return _resp(item)

    async def _list(self):
        if self.models_ids is None:
            raise _http_error(openai.NotFoundError, 404)
        return SimpleNamespace(data=[SimpleNamespace(id=i) for i in self.models_ids])

    def with_options(self, **_):
        return self


def make(script, json_mode="json_object", reasoning_effort=None, models=None):
    client = FakeClient(script, models)
    p = OpenAICompatProvider(name="deepseek", base_url="https://llm.invalid", model="m1", api_key="k",
                             json_mode=json_mode, reasoning_effort=reasoning_effort, client=client)
    return p, client


# ------------------------------------------------------------------------------------------ contract
def test_providers_satisfy_protocol():
    p, _ = make([])
    for provider in (p, MockProvider()):
        assert isinstance(provider, LLMProvider)
        assert isinstance(provider.name, str) and isinstance(provider.model, str)
        assert isinstance(provider.is_local, bool)


async def test_health_shape_is_shared():
    p, _ = make([], models=["m1"])
    for provider in (p, MockProvider()):
        h = await provider.health()
        assert set(h) == {"provider", "model", "is_local", "ok", "latency_ms", "error"}
        assert h["ok"] is True


# ------------------------------------------------------------------------------------------ parsing
def test_parse_json_text_variants():
    assert parse_json_text('{"ok": true}') == {"ok": True}
    assert parse_json_text('```json\n{"ok": true}\n```') == {"ok": True}
    assert parse_json_text('```\n{"ok": false}\n```') == {"ok": False}
    assert parse_json_text('Here is the result: {"ok": true} done.') == {"ok": True}
    for bad in (None, "", "not json", "{ok: true"):
        with pytest.raises(ValueError):
            parse_json_text(bad)


def test_drop_disallowed_nulls_lets_defaults_apply():
    data = {"stroke_signs": {"face": None}, "stroke_mimic_hints": None, "age": None}
    cleaned = drop_disallowed_nulls(data, TriageExtraction)
    assert "stroke_mimic_hints" not in cleaned and cleaned["age"] is None
    assert TriageExtraction.model_validate(cleaned).stroke_mimic_hints == []
    assert TriageExtraction.model_validate(drop_disallowed_nulls({"stroke_signs": None}, TriageExtraction))


# ------------------------------------------------------------------------------------------ complete_json
async def test_valid_first_try_and_request_shape():
    p, client = make(['{"ok": true}'], reasoning_effort="none")
    out = await p.complete_json("Answer as json.", "question", Small)
    assert out == Small(ok=True)
    assert p.last_attempts == 1
    call = client.calls[0]
    assert call["response_format"] == {"type": "json_object"}
    assert call["extra_body"] == {"reasoning_effort": "none"}
    assert call["temperature"] == 0 and call["model"] == "m1"


async def test_json_schema_mode_sends_schema():
    p, client = make(['{"ok": true}'], json_mode="json_schema")
    await p.complete_json("sys", "user", Small)
    rf = client.calls[0]["response_format"]
    assert rf["type"] == "json_schema" and rf["json_schema"]["schema"]["properties"]["ok"]
    assert "extra_body" not in client.calls[0]


async def test_none_mode_parses_free_text_with_fences():
    p, client = make(['Sure:\n```json\n{"ok": true}\n```'], json_mode="none")
    assert (await p.complete_json("Return json", "x", Small)).ok is True
    assert "response_format" not in client.calls[0]


async def test_json_object_without_json_word_gets_schema_appended():
    p, client = make(['{"ok": true}'])
    await p.complete_json("Say ok.", "x", Small)
    system = client.calls[0]["messages"][0]["content"]
    assert "JSON schema" in system and '"ok"' in system


async def test_retry_once_with_validation_error_fed_back():
    p, client = make(['{"note": "missing"}', '```json\n{"ok": true}\n```'])
    out = await p.complete_json("json please", "x", Small)
    assert out.ok is True and p.last_attempts == 2
    second = client.calls[1]["messages"]
    assert second[-2] == {"role": "assistant", "content": '{"note": "missing"}'}
    assert second[-1]["role"] == "user" and "ok" in second[-1]["content"] and "Field required" in second[-1]["content"]


async def test_retry_on_unparseable_then_give_up():
    p, client = make(["this is not json", '{"ok": "maybe"}'])
    with pytest.raises(LLMOutputError):
        await p.complete_json("json please", "x", Small)
    assert len(client.calls) == 2  # exactly one retry


async def test_rejected_reasoning_effort_is_dropped_gracefully():
    p, client = make([_http_error(openai.UnprocessableEntityError, 422), '{"ok": true}'], reasoning_effort="none")
    assert (await p.complete_json("json", "x", Small)).ok is True
    assert "extra_body" in client.calls[0] and "extra_body" not in client.calls[1]
    assert p.reasoning_effort is None  # remembered for later calls


async def test_rejected_json_schema_falls_back_to_json_object():
    p, client = make([_http_error(openai.BadRequestError, 400), '{"ok": true}'], json_mode="json_schema")
    assert (await p.complete_json("sys", "user", Small)).ok is True
    assert client.calls[1]["response_format"] == {"type": "json_object"}
    assert "json" in client.calls[1]["messages"][0]["content"].lower()


async def test_bad_request_with_nothing_to_degrade_is_unavailable():
    p, _ = make([_http_error(openai.BadRequestError, 400)])
    with pytest.raises(LLMUnavailableError):
        await p.complete_json("json", "x", Small)


async def test_network_error_is_unavailable():
    p, _ = make([openai.APIConnectionError(request=httpx.Request("POST", "https://llm.invalid"))])
    with pytest.raises(LLMUnavailableError):
        await p.complete_json("json", "x", Small)


async def test_never_logs_prompt_transcript_or_output(caplog):
    caplog.set_level(logging.DEBUG)
    p, _ = make(['{"ok": "Secretname"}', '{"ok": true, "note": "Secretstrasse"}'])
    system, user = build_messages(SECRET_TRANSCRIPT)
    await p.complete_json(system, user, Small)
    assert "provider=deepseek" in caplog.text and "latency_ms=" in caplog.text
    assert "Secret" not in caplog.text


async def test_health_reports_missing_model_and_errors():
    p, _ = make([], models=["other"])
    h = await p.health()
    assert h["ok"] is False and "m1" in h["error"]

    p, _ = make(['{"ok": true}'], models=None)  # /models 404 -> live probe
    assert (await p.health())["ok"] is True

    p, _ = make([openai.APIConnectionError(request=httpx.Request("POST", "https://llm.invalid"))])
    h = await p.health(probe=True)
    assert h["ok"] is False and h["error"]


# ------------------------------------------------------------------------------------------ mock provider
async def test_mock_keyword_extraction_from_prompt():
    transcript = (
        "Dispatcher: Where is the emergency?\n"
        "Caller: Lindenstrasse 4 in Gardelegen. My wife, 81 years old, her speech is all slurred.\n"
        "Dispatcher: Is one side of her mouth drooping?\nCaller: Yes.\n"
        "Dispatcher: Since when?\nCaller: Half an hour ago, I was sitting right next to her. She takes Eliquis."
    )
    system, user = build_messages(transcript)
    ex = await MockProvider().complete_json(system, user, TriageExtraction)
    assert ex.location_text == "Lindenstrasse 4, Gardelegen"
    assert ex.stroke_signs.speech is True and ex.stroke_signs.face is True
    assert ex.stroke_signs.arm is None
    assert ex.age == 81
    assert ex.anticoagulants is True
    assert ex.last_known_well == "half an hour ago"
    assert ex.onset_witnessed is True


def test_mock_negation_and_mimics():
    ex = keyword_extract(
        "Caller: He's diabetic and has hardly eaten today. He doesn't take any blood thinners. "
        "His face isn't drooping. He's talking really strangely."
    )
    assert ex.anticoagulants is False
    assert ex.stroke_signs.face is False
    assert ex.stroke_signs.speech is True
    assert ex.stroke_mimic_hints == ["hypoglycaemia"]


def test_mock_negated_mimic_is_ignored():
    ex = keyword_extract("Caller: She is not diabetic and she didn't have a seizure. Her arm is weak.")
    assert ex.stroke_mimic_hints == []
    assert ex.stroke_signs.arm is True


@pytest.mark.parametrize(
    ("drug", "expected"),
    [("warfarin", True), ("Eliquis", True), ("apixaban", True), ("Xarelto", True), ("rivaroxaban", True),
     ("Pradaxa", True), ("dabigatran", True), ("aspirin", None)],
)
def test_mock_anticoagulant_names(drug, expected):
    assert keyword_extract(f"Caller: He takes {drug} every day.").anticoagulants is expected


def test_mock_aspirin_only_answer_is_not_anticoagulated():
    ex = keyword_extract("Dispatcher: Does she take blood thinners?\nCaller: Only aspirin, nothing else.")
    assert ex.anticoagulants is False


def test_mock_signs_english_phrasing():
    ex = keyword_extract(
        "Caller: His face is drooping, he can't lift his right arm and his right leg gave way. "
        "His words are all jumbled and his eyes are turned to the left. He's seeing double. "
        "He ignores his left side completely."
    )
    s = ex.stroke_signs
    assert (s.face, s.arm, s.leg, s.speech, s.gaze, s.vision, s.neglect) == (True,) * 7


def test_mock_wake_up():
    ex = keyword_extract("Caller: My mother was like this when she woke up this morning, her arm is completely limp.")
    assert ex.wake_up_stroke is True and ex.onset_witnessed is False
    assert ex.stroke_signs.arm is True
    assert ex.last_known_well is not None and "woke up" in ex.last_known_well


async def test_mock_returns_recorded_fixture_verbatim():
    fx = json.loads((factory_fixture_path()).read_text(encoding="utf-8"))
    system, user = build_messages(fx["transcript"])
    ex = await MockProvider().complete_json(system, user, TriageExtraction)
    assert ex == TriageExtraction.model_validate(fx["extraction"])


async def test_mock_other_schema_reads_named_fixture_or_defaults():
    class NoFixtureSchema(BaseModel):
        value: int = 3

    assert (await MockProvider().complete_json("s", "u", NoFixtureSchema)).value == 3
    with pytest.raises(LLMOutputError):
        await MockProvider().complete_json("s", "u", Small)  # required field, no fixture


def factory_fixture_path():
    from app.llm.mock import FIXTURES_DIR
    return FIXTURES_DIR / "extractions" / "demo_salzwedel_lvo.json"


# ------------------------------------------------------------------------------------------ factory
def _settings(**kw) -> Settings:
    return Settings(_env_file=None, **kw)


def test_build_mock_and_vllm_guard():
    assert factory.build_provider("mock", _settings()).name == "mock"
    with pytest.raises(factory.ProviderConfigError):
        factory.build_provider("vllm", _settings(llm_provider="mock"))
    with pytest.raises(factory.ProviderConfigError):
        factory.build_provider("gpt-17", _settings())


def test_build_deepseek_requires_key_and_uses_settings():
    with pytest.raises(factory.ProviderConfigError):
        factory.build_provider("deepseek", _settings(llm_provider="deepseek", llm_api_key=""))
    p = factory.build_provider("deepseek", _settings(llm_provider="deepseek", llm_api_key="k", llm_model="deepseek-x"))
    assert (p.name, p.model, p.is_local, p.json_mode) == ("deepseek", "deepseek-x", False, "json_object")
    assert p.reasoning_effort == factory.DEEPSEEK_REASONING_EFFORT


def test_build_ollama_defaults_when_not_configured():
    p = factory.build_provider("ollama", _settings(llm_provider="deepseek", llm_api_key="k"))
    assert p.base_url == "http://localhost:11434/v1"
    assert p.model == "gemma3n:e4b" and p.json_mode == "json_schema" and p.is_local is True
    assert p.reasoning_effort == "none"  # thinking off: thinking models return empty content otherwise


def test_build_ollama_from_env_when_configured():
    s = _settings(llm_provider="ollama", llm_base_url="http://gpu-box:11434/v1", llm_model="tib-gemma3n",
                  llm_json_mode="json_schema", llm_is_local=True)
    p = factory.build_provider("ollama", s)
    assert (p.base_url, p.model, p.is_local) == ("http://gpu-box:11434/v1", "tib-gemma3n", True)


def test_runtime_switch_and_fallback(monkeypatch):
    factory.reset_provider()
    try:
        assert factory.set_provider("mock") is factory.get_provider()
        assert factory.set_provider("ollama").name == "ollama"
        assert factory.get_provider().name == "ollama"
        # unusable configured provider -> mock fallback on first use
        factory.reset_provider()
        monkeypatch.setattr(factory, "get_settings", lambda: _settings(llm_provider="deepseek", llm_api_key=""))
        assert factory.get_provider().name == "mock"
    finally:
        factory.reset_provider()


@pytest.mark.parametrize(
    ("transcript", "age"),
    [
        ("Caller: My husband, 74, can't speak.", 74),
        ("Caller: I'm 28 and my vision is blurred.", 28),
        ("Caller: She's 78 and her arm is weak.", 78),
        ("Caller: He is a 66-year-old man.", 66),
        ("Dispatcher: How old is your mother?\nCaller: 81.", 81),
        ("Caller: She is eighty years old.", 80),
        ("Caller: He collapsed at 14:10.", None),
        ("Caller: She's been like this for 20 minutes.", None),
    ],
)
def test_mock_age(transcript, age):
    assert keyword_extract(transcript).age == age


@pytest.mark.parametrize(
    ("transcript", "location"),
    [
        ("Caller: Breite Strasse 40 in Wernigerode.", "Breite Strasse 40, Wernigerode"),
        ("Caller: We're at Burgstrasse 12, Salzwedel.", "Burgstrasse 12, Salzwedel"),
        ("Caller: Ludwig-Wucherer-Strasse 30 in Halle, third floor.", "Ludwig-Wucherer-Strasse 30, Halle"),
        ("Caller: On the B71 just past Klötze towards Salzwedel.", "Klötze"),
        ("Caller: Springstrasse 12 in Koethen.", "Springstrasse 12, Köthen"),
        ("Caller: I don't know the address.", None),
    ],
)
def test_mock_location(transcript, location):
    assert keyword_extract(transcript).location_text == location
