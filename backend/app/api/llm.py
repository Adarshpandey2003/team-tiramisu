"""LLM status badge + runtime provider switch.

GET  /api/llm/health            -> LlmHealth, cached 60 s per provider (cheap reachability check)
GET  /api/llm/health?probe=1    -> forces a tiny live completion (bypasses + refreshes the cache)
POST /api/llm/provider          -> {provider} switch at runtime (live A/B in the demo), returns LlmHealth
"""
from __future__ import annotations

import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.llm.base import LLMProvider
from app.llm.factory import ProviderConfigError, get_provider, set_provider

router = APIRouter()

HEALTH_TTL_S = 60.0


class LlmHealth(BaseModel):
    provider: str
    model: str
    is_local: bool
    ok: bool
    latency_ms: int | None = None
    error: str | None = None


class SwitchProviderRequest(BaseModel):
    provider: Literal["deepseek", "ollama", "vllm", "mock"]


_cache: dict[tuple[str, str, str], tuple[float, dict]] = {}


def _key(p: LLMProvider) -> tuple[str, str, str]:
    return (p.name, p.model, str(getattr(p, "base_url", "")))


async def _health(provider: LLMProvider, probe: bool) -> LlmHealth:
    key = _key(provider)
    hit = _cache.get(key)
    if not probe and hit and time.monotonic() - hit[0] < HEALTH_TTL_S:
        return LlmHealth(**hit[1])
    result = await provider.health(probe=probe)
    _cache[key] = (time.monotonic(), result)
    return LlmHealth(**result)


@router.get("/health", response_model=LlmHealth)
async def llm_health(probe: bool = Query(False), provider: LLMProvider = Depends(get_provider)) -> LlmHealth:
    return await _health(provider, probe)


@router.post("/provider", response_model=LlmHealth)
async def switch_provider(req: SwitchProviderRequest) -> LlmHealth:
    try:
        provider = set_provider(req.provider)
    except ProviderConfigError as e:
        raise HTTPException(status_code=400, detail=str(e)) from None
    _cache.pop(_key(provider), None)
    return await _health(provider, probe=False)
