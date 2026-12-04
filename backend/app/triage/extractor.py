"""Transcript -> TriageExtraction (LLM) -> deterministic post-processing (LKW, checklist, FAST flag).

The LLM only extracts fields and phrases the next question. Everything that drives a decision
(LKW timestamp, which question comes first, FAST positivity) is computed in Python here.
"""
from __future__ import annotations

import json
import logging
import re
import time
from functools import lru_cache
from pathlib import Path

from app.llm.base import LLMError, LLMProvider
from app.llm.mock import MockProvider
from app.triage.checklist import build_ask_next, fast_positive, question_topic
from app.triage.lkw import normalize_lkw
from app.triage.schema import AskNextItem, ExtractResponse, TriageExtraction

log = logging.getLogger(__name__)

PROMPT_VERSION = "extract_v1"
PROMPTS_DIR = Path(__file__).resolve().parents[1] / "llm" / "prompts"
MAX_TRANSCRIPT_CHARS = 12_000          # ~10 min of speech; keep the tail (most recent information)
MAX_SUGGESTED_QUESTION_CHARS = 200

_SYSTEM_MARK = "=== SYSTEM ==="
_USER_MARK = "=== USER ==="


@lru_cache(maxsize=4)
def load_prompt(version: str = PROMPT_VERSION) -> tuple[str, str]:
    """(system, user_template) from `app/llm/prompts/<version>.md`, with the JSON schema filled in."""
    text = (PROMPTS_DIR / f"{version}.md").read_text(encoding="utf-8")
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)  # header comment is documentation, not prompt
    parts = re.split(rf"^[ \t]*({re.escape(_SYSTEM_MARK)}|{re.escape(_USER_MARK)})[ \t]*$", text, flags=re.MULTILINE)
    # parts = [preamble, mark, body, mark, body]; markers must be on their own line, in this order
    if [p for p in parts[1::2]] != [_SYSTEM_MARK, _USER_MARK]:
        raise ValueError(f"prompt {version} needs one '{_SYSTEM_MARK}' line followed by one '{_USER_MARK}' line")
    system, user = parts[2].strip(), parts[4].strip()
    schema = json.dumps(TriageExtraction.model_json_schema(), ensure_ascii=False)
    return system.replace("{{schema}}", schema), user


def build_messages(transcript: str, version: str = PROMPT_VERSION) -> tuple[str, str]:
    system, user_tpl = load_prompt(version)
    return system, user_tpl.replace("{{transcript}}", transcript)


def _trim(transcript: str) -> str:
    t = transcript.strip()
    return t[-MAX_TRANSCRIPT_CHARS:] if len(t) > MAX_TRANSCRIPT_CHARS else t


def apply_llm_question(ask_next: list[AskNextItem], suggested: str | None) -> list[AskNextItem]:
    """Use the LLM's phrasing for the first item only if it is about the same field; else keep the
    deterministic English text. The ORDER is always the checklist's."""
    if not ask_next or not suggested:
        return ask_next
    q = " ".join(suggested.split())
    if not q or len(q) > MAX_SUGGESTED_QUESTION_CHARS or question_topic(q) != ask_next[0].field:
        return ask_next
    return [ask_next[0].model_copy(update={"question": q}), *ask_next[1:]]


def postprocess(extraction: TriageExtraction, now_iso: str | None) -> tuple[str | None, list[AskNextItem], bool]:
    try:
        lkw_iso = normalize_lkw(extraction.last_known_well, now_iso)
    except ValueError:  # malformed now_iso from the client: fall back to the server clock
        lkw_iso = normalize_lkw(extraction.last_known_well, None)
    ask = apply_llm_question(build_ask_next(extraction, lkw_iso), extraction.suggested_next_question)
    return lkw_iso, ask, fast_positive(extraction)


async def extract(
    transcript: str,
    provider: LLMProvider,
    now_iso: str | None = None,
    *,
    fallback: bool = True,
) -> ExtractResponse:
    """Run extraction. With `fallback=True` an LLM failure degrades to the offline keyword extractor so the
    dispatch screen keeps working; the response then names the mock provider and the reason in `model`."""
    t0 = time.perf_counter()
    text = _trim(transcript)
    name, model, is_local = provider.name, provider.model, provider.is_local

    if not text:
        extraction = TriageExtraction()
    else:
        system, user = build_messages(text)
        try:
            extraction = await provider.complete_json(system, user, TriageExtraction)
        except LLMError as e:
            if not fallback:
                raise
            log.warning("llm extraction failed provider=%s model=%s error=%s; using keyword fallback",
                        provider.name, provider.model, type(e).__name__)
            mock = MockProvider()
            extraction = await mock.complete_json(system, user, TriageExtraction)
            name, model, is_local = mock.name, f"{mock.model} (fallback: {provider.name} unreachable)", True

    lkw_iso, ask_next, fast = postprocess(extraction, now_iso)
    latency_ms = int(round((time.perf_counter() - t0) * 1000))
    log.info("triage extract provider=%s model=%s latency_ms=%d", name, model, latency_ms)
    return ExtractResponse(
        extraction=extraction,
        lkw_iso=lkw_iso,
        ask_next=ask_next,
        fast_positive=fast,
        provider=name,
        model=model,
        is_local=is_local,
        latency_ms=latency_ms,
    )
