"""The LLM interface the rest of the app depends on.

Nothing outside `app/llm/` imports a concrete provider: routers get one injected via
`app.llm.factory.get_provider` (FastAPI dependency). Every backend (DeepSeek, Ollama, vLLM,
fine-tuned model, offline mock) implements this protocol.

Golden rule: providers only *extract* structured fields. All clinical logic is deterministic Python.
"""
from __future__ import annotations

from typing import Protocol, TypeVar, runtime_checkable

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


class LLMError(Exception):
    """Base class for provider failures. Messages never contain prompt or transcript content."""


class LLMUnavailableError(LLMError):
    """Network error, timeout, auth error or HTTP error from the model server."""


class LLMOutputError(LLMError):
    """The model answered, but even after one corrective retry the output was not valid for the schema."""


@runtime_checkable
class LLMProvider(Protocol):
    name: str          # "deepseek" | "ollama" | "vllm" | "mock"
    model: str         # e.g. "deepseek-v4-pro", "gemma3n:e4b"
    is_local: bool     # True when no data leaves the machine / data centre

    async def complete_json(self, system: str, user: str, schema: type[T]) -> T:
        """Return the model's answer parsed and validated as `schema`. Raises `LLMError`."""
        ...

    async def health(self, probe: bool = False) -> dict:
        """`{provider, model, is_local, ok, latency_ms, error}`.

        probe=False: cheap reachability check. probe=True: a tiny live completion.
        """
        ...


def health_dict(provider: LLMProvider, ok: bool, latency_ms: int | None, error: str | None = None) -> dict:
    """Shape shared by all providers; mirrors `LlmHealth` in frontend/src/api/types.ts."""
    return {
        "provider": provider.name,
        "model": provider.model,
        "is_local": provider.is_local,
        "ok": ok,
        "latency_ms": latency_ms,
        "error": error,
    }
