"""Provider factory + FastAPI dependency. The only place that knows concrete provider classes.

Default provider comes from settings (.env). `set_provider(name)` switches at runtime (POST /api/llm/provider)
for a live A/B in the demo. Switching to a provider that is not the one configured in .env uses sensible
defaults (Ollama: http://localhost:11434/v1, gemma3n:e4b, json_schema, local).
"""
from __future__ import annotations

import logging
from typing import Literal

from app.llm.base import LLMProvider
from app.llm.mock import MockProvider
from app.llm.openai_compat import DEEPSEEK_REASONING_EFFORT, OpenAICompatProvider
from app.settings import Settings, get_settings

log = logging.getLogger(__name__)

ProviderName = Literal["deepseek", "ollama", "vllm", "mock"]
PROVIDER_NAMES: tuple[str, ...] = ("deepseek", "ollama", "vllm", "mock")

DEEPSEEK_DEFAULTS = {"base_url": "https://api.deepseek.com", "model": "deepseek-v4-pro", "json_mode": "json_object"}
OLLAMA_DEFAULTS = {"base_url": "http://localhost:11434/v1", "model": "gemma3n:e4b", "json_mode": "json_schema"}


class ProviderConfigError(ValueError):
    """Requested provider cannot be built with the current configuration."""


def build_provider(name: str, settings: Settings | None = None) -> LLMProvider:
    s = settings or get_settings()
    if name == "mock":
        return MockProvider()
    configured = s.llm_provider == name

    if name == "deepseek":
        cfg = ({"base_url": s.llm_base_url, "model": s.llm_model, "json_mode": s.llm_json_mode}
               if configured else DEEPSEEK_DEFAULTS)
        if not s.llm_api_key:
            raise ProviderConfigError("deepseek needs LLM_API_KEY in backend/.env")
        return OpenAICompatProvider(
            name="deepseek", api_key=s.llm_api_key, timeout_s=s.llm_timeout_s,
            is_local=s.llm_is_local if configured else False,
            reasoning_effort=DEEPSEEK_REASONING_EFFORT, **cfg,
        )
    if name == "ollama":
        cfg = ({"base_url": s.llm_base_url, "model": s.llm_model, "json_mode": s.llm_json_mode}
               if configured else OLLAMA_DEFAULTS)
        return OpenAICompatProvider(
            name="ollama", api_key="ollama", is_local=True,
            # local CPU/GPU inference of a 4B model is slower than the cloud; give it room
            timeout_s=max(s.llm_timeout_s, 60),
            # Thinking models (e.g. medgemma2 / gemma4) otherwise spend the token budget on hidden reasoning and
            # return empty content. Ollama maps "none" to think=false; servers that reject it are degraded gracefully.
            reasoning_effort="none", **cfg,
        )
    if name == "vllm":
        if not configured:
            raise ProviderConfigError("vllm is only available when configured in backend/.env (LLM_PROVIDER=vllm)")
        return OpenAICompatProvider(
            name="vllm", base_url=s.llm_base_url, model=s.llm_model, api_key=s.llm_api_key,
            json_mode=s.llm_json_mode, timeout_s=s.llm_timeout_s, is_local=s.llm_is_local,
        )
    raise ProviderConfigError(f"unknown provider '{name}' (expected one of {', '.join(PROVIDER_NAMES)})")


_active: LLMProvider | None = None


def get_provider() -> LLMProvider:
    """FastAPI dependency: the active provider (built lazily from settings, falls back to mock)."""
    global _active
    if _active is None:
        name = get_settings().llm_provider
        try:
            _active = build_provider(name)
        except ProviderConfigError as e:
            log.warning("llm provider %s not usable (%s); using mock", name, e)
            _active = MockProvider()
        log.info("llm provider active: %s / %s (local=%s)", _active.name, _active.model, _active.is_local)
    return _active


def set_provider(name: str) -> LLMProvider:
    """Switch the active provider at runtime. Raises ProviderConfigError if it cannot be built."""
    global _active
    provider = build_provider(name)
    _active = provider
    log.info("llm provider switched: %s / %s (local=%s)", provider.name, provider.model, provider.is_local)
    return provider


def reset_provider() -> None:
    """Forget the runtime choice (tests); next get_provider() rebuilds from settings."""
    global _active
    _active = None
