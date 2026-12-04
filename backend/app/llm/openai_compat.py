"""One provider for every OpenAI-compatible Chat Completions server: DeepSeek, Ollama, vLLM.

- `json_mode`:
    * "json_schema": `response_format={"type": "json_schema", ...}` (Ollama, vLLM, OpenAI).
    * "json_object": `response_format={"type": "json_object"}` (DeepSeek). The schema + an example must be in
      the prompt and the prompt must contain the word "json" — the extract prompt file does both; as a
      safety net a schema block is appended here if the word is missing.
    * "none": no response_format, JSON is parsed out of free text (code fences stripped).
- Output is always validated with Pydantic. On failure the model gets ONE retry with the validation error.
- Servers that reject an optional feature (reasoning_effort, json_schema) are degraded gracefully.
- Logging: provider, model, latency, attempt count. Never prompts, transcripts or model output.
"""
from __future__ import annotations

import json
import logging
import re
import time
import types
import typing
from typing import Any

import openai
from openai import AsyncOpenAI
from pydantic import BaseModel, ValidationError

from app.llm.base import LLMOutputError, LLMUnavailableError, T, health_dict

log = logging.getLogger(__name__)

# DeepSeek reasoning models (deepseek-v4-pro) accept `reasoning_effort` (unknown values -> HTTP 422).
# Measured on the 24 eval transcripts (see eval/README.md): "none" switches thinking off and gives 100 % field
# accuracy at ~1.9 s mean, vs. ~14 s mean / 28 s p95 for "low" and slower still for the default effort.
# Extraction is copy-what-was-said, not reasoning. Servers that reject the field get it dropped (`_degrade`).
DEEPSEEK_REASONING_EFFORT = "none"

_RETRY_FEEDBACK = (
    "Your last answer was not valid JSON for the schema. Errors: {errors}\n"
    "Answer again now with only the corrected JSON object, no explanations."
)
_SCHEMA_SUFFIX = "\n\nAnswer with only a JSON object that matches this JSON schema:\n{schema}"

# Health probe: smallest possible live completion.
_PROBE_SYSTEM = 'Answer with only this JSON object: {"ok": true}'
_PROBE_USER = "Status check. Return the json."


class _Probe(BaseModel):
    ok: bool


_FENCE_RE = re.compile(r"^\s*```(?:json|JSON)?\s*\n?(.*?)\n?\s*```\s*$", re.DOTALL)


def parse_json_text(text: str | None) -> Any:
    """Parse JSON from model output, tolerating ```json fences and prose around a single object."""
    if text is None or not text.strip():
        raise ValueError("empty answer (no JSON)")
    s = text.strip()
    m = _FENCE_RE.match(s)
    if m:
        s = m.group(1).strip()
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        start, end = s.find("{"), s.rfind("}")
        if start != -1 and end > start:
            try:
                return json.loads(s[start : end + 1])
            except json.JSONDecodeError as e:
                raise ValueError(f"invalid JSON ({e.msg}, position {e.pos})") from None
        raise ValueError("no JSON object found") from None


def _allows_none(annotation: Any) -> bool:
    if annotation is None or annotation is type(None):
        return True
    origin = typing.get_origin(annotation)
    if origin in (typing.Union, types.UnionType):
        return type(None) in typing.get_args(annotation)
    return annotation is Any


def _model_in(annotation: Any) -> type[BaseModel] | None:
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        return annotation
    for arg in typing.get_args(annotation):
        if isinstance(arg, type) and issubclass(arg, BaseModel):
            return arg
    return None


def drop_disallowed_nulls(data: Any, schema: type[BaseModel]) -> Any:
    """Models often send `null` for fields that have a default but are not nullable (e.g. an empty list).
    Drop those keys so the default applies instead of burning a retry. Recurses into nested models."""
    if not isinstance(data, dict):
        return data
    out = dict(data)
    for name, field in schema.model_fields.items():
        if name not in out:
            continue
        value = out[name]
        if value is None and not field.is_required() and not _allows_none(field.annotation):
            del out[name]
            continue
        nested = _model_in(field.annotation)
        if nested is not None and isinstance(value, dict):
            out[name] = drop_disallowed_nulls(value, nested)
    return out


def _describe_validation_error(e: ValidationError) -> str:
    # include_input=False: never echo values (they may come from the transcript) into logs/errors.
    parts = [f"{'.'.join(str(p) for p in err['loc']) or '<root>'}: {err['msg']}" for err in e.errors(include_input=False)]
    return "; ".join(parts[:8])


def _safe_api_error(e: Exception) -> str:
    """Class name + HTTP status only: server messages can echo (masked) keys or request content."""
    status = getattr(e, "status_code", None)
    return f"{type(e).__name__}" + (f" (HTTP {status})" if status else "")


class OpenAICompatProvider:
    def __init__(
        self,
        *,
        name: str,
        base_url: str,
        model: str,
        api_key: str = "",
        json_mode: str = "json_object",
        timeout_s: float = 30,
        is_local: bool = False,
        reasoning_effort: str | None = None,
        client: Any | None = None,
    ) -> None:
        self.name = name
        self.model = model
        self.is_local = is_local
        self.base_url = base_url
        self.json_mode = json_mode
        self.timeout_s = timeout_s
        self.reasoning_effort = reasoning_effort
        # max_retries=1: bounded latency for the live dispatch flow (SDK retries connection errors / 5xx once).
        self.client = client or AsyncOpenAI(
            base_url=base_url, api_key=api_key or "not-needed", timeout=timeout_s, max_retries=1
        )
        self.last_attempts = 0      # 1 = valid on first try, 2 = needed the corrective retry (eval reads this)
        self.last_latency_ms = 0

    # ------------------------------------------------------------------ public API
    async def complete_json(self, system: str, user: str, schema: type[T]) -> T:
        if self.json_mode != "json_schema" and "json" not in (system + user).lower():
            system += _SCHEMA_SUFFIX.format(schema=json.dumps(schema.model_json_schema(), ensure_ascii=False))
        messages: list[dict[str, str]] = [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ]
        t0 = time.perf_counter()
        for attempt in (1, 2):
            content = await self._chat(messages, schema)
            try:
                data = drop_disallowed_nulls(parse_json_text(content), schema)
                result = schema.model_validate(data)
            except (ValueError, ValidationError) as e:
                errors = _describe_validation_error(e) if isinstance(e, ValidationError) else str(e)
                if attempt == 2:
                    self._log(t0, attempt, ok=False)
                    raise LLMOutputError(f"{self.name}/{self.model}: invalid output after retry: {errors}") from None
                log.info("llm invalid output provider=%s model=%s attempt=1 -> retry", self.name, self.model)
                messages += [
                    {"role": "assistant", "content": content or ""},
                    {"role": "user", "content": _RETRY_FEEDBACK.format(errors=errors)},
                ]
                continue
            self.last_attempts = attempt
            self._log(t0, attempt, ok=True)
            return result
        raise AssertionError("unreachable")  # pragma: no cover

    async def health(self, probe: bool = False) -> dict:
        t0 = time.perf_counter()
        try:
            if probe:
                await self.complete_json(_PROBE_SYSTEM, _PROBE_USER, _Probe)
            else:
                try:
                    models = await self.client.with_options(timeout=min(self.timeout_s, 8)).models.list()
                except openai.NotFoundError:  # server without /models: fall back to a live probe
                    await self.complete_json(_PROBE_SYSTEM, _PROBE_USER, _Probe)
                else:
                    ids = [m.id for m in getattr(models, "data", [])]
                    if ids and self.model not in ids:
                        return health_dict(self, False, _ms(t0), f"model '{self.model}' not available on the server")
        except openai.OpenAIError as e:
            return health_dict(self, False, _ms(t0), _safe_api_error(e))
        except Exception as e:  # LLMError or anything unexpected; message is content-free by construction
            return health_dict(self, False, _ms(t0), str(e)[:300])
        return health_dict(self, True, _ms(t0))

    # ------------------------------------------------------------------ internals
    def _request_kwargs(self, messages: list[dict[str, str]], schema: type[BaseModel]) -> dict[str, Any]:
        kwargs: dict[str, Any] = {"model": self.model, "messages": messages, "temperature": 0}
        if self.json_mode == "json_schema":
            kwargs["response_format"] = {
                "type": "json_schema",
                "json_schema": {"name": schema.__name__, "schema": schema.model_json_schema(), "strict": False},
            }
        elif self.json_mode == "json_object":
            kwargs["response_format"] = {"type": "json_object"}
        if self.reasoning_effort:
            kwargs["extra_body"] = {"reasoning_effort": self.reasoning_effort}
        return kwargs

    def _degrade(self) -> bool:
        """Drop one optional feature after a 400/422. Returns False when nothing is left to drop."""
        if self.reasoning_effort:
            log.warning("llm provider=%s rejected reasoning_effort; disabling it", self.name)
            self.reasoning_effort = None
            return True
        if self.json_mode == "json_schema":
            log.warning("llm provider=%s rejected json_schema; falling back to json_object", self.name)
            self.json_mode = "json_object"
            return True
        return False

    async def _chat(self, messages: list[dict[str, str]], schema: type[BaseModel]) -> str | None:
        while True:
            try:
                resp = await self.client.chat.completions.create(**self._request_kwargs(messages, schema))
            except (openai.BadRequestError, openai.UnprocessableEntityError) as e:
                if self._degrade():
                    if self.json_mode == "json_object" and "json" not in "".join(m["content"] for m in messages).lower():
                        messages[0]["content"] += _SCHEMA_SUFFIX.format(
                            schema=json.dumps(schema.model_json_schema(), ensure_ascii=False)
                        )
                    continue
                raise LLMUnavailableError(f"{self.name}: {_safe_api_error(e)}") from None
            except openai.OpenAIError as e:
                raise LLMUnavailableError(f"{self.name}: {_safe_api_error(e)}") from None
            if not resp.choices:
                return None
            return resp.choices[0].message.content

    def _log(self, t0: float, attempts: int, ok: bool) -> None:
        self.last_latency_ms = _ms(t0)
        log.info(
            "llm call provider=%s model=%s latency_ms=%d attempts=%d ok=%s",
            self.name, self.model, self.last_latency_ms, attempts, ok,
        )


def _ms(t0: float) -> int:
    return int(round((time.perf_counter() - t0) * 1000))
