"""Crew case assistant: minimised case facts (Python) -> configured LLM phrases the answer -> AssistantReply.

Golden rule: facts, times and thresholds are computed in app/assistant/facts.py; the LLM only phrases them and never
changes the routing. If the provider is the mock, unavailable, too slow or returns invalid JSON twice, the
deterministic rules (app/assistant/rules.py, provider "rules") answer instead.

Privacy: questions, answers, vitals and facts are never logged or stored. Logs carry provider, model and latency only.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from app.assistant.facts import build_facts
from app.assistant.models import (AssistantContext, AssistantLLMOutput, AssistantReply, AssistantRequest,
                                  AssistantTurn, VitalSigns)
from app.assistant.rules import NEXT, RULES_MODEL, RULES_PROVIDER, follow_ups, intent_of, rules_reply
from app.cases.models import Case
from app.llm.base import LLMProvider

log = logging.getLogger(__name__)

PROMPT_VERSION = "assistant_v1"
PROMPTS_DIR = Path(__file__).resolve().parents[1] / "llm" / "prompts"
CONTEXT_TURNS = 10            # only the last turns go to the LLM
CONTEXT_TURN_CHARS = 1000
MAX_REPLY_CHARS = 1000        # the frontend sends replies back as turns (<= 1000 chars each)
MAX_SUGGESTIONS = 3
MAX_SUGGESTION_CHARS = 120
DEFAULT_TIMEOUT_S = 30

_SYSTEM_MARK, _USER_MARK = "=== SYSTEM ===", "=== USER ==="


@lru_cache(maxsize=4)
def load_prompt(version: str = PROMPT_VERSION) -> tuple[str, str]:
    """(system, user_template) from app/llm/prompts/<version>.md (same format as extract_v1.md)."""
    text = re.sub(r"<!--.*?-->", "", (PROMPTS_DIR / f"{version}.md").read_text(encoding="utf-8"), flags=re.DOTALL)
    parts = re.split(rf"^[ \t]*({re.escape(_SYSTEM_MARK)}|{re.escape(_USER_MARK)})[ \t]*$", text, flags=re.MULTILINE)
    if parts[1::2] != [_SYSTEM_MARK, _USER_MARK]:
        raise ValueError(f"prompt {version} needs one '{_SYSTEM_MARK}' line followed by one '{_USER_MARK}' line")
    return parts[2].strip(), parts[4].strip()


def build_messages(case: Case, req: AssistantRequest, now: datetime) -> tuple[str, str]:
    """(system, user) for the LLM: minimised facts + the last CONTEXT_TURNS turns, each capped."""
    system, user_tpl = load_prompt()
    turns = [{"role": t.role, "content": t.content.strip()[:CONTEXT_TURN_CHARS]}
             for t in req.messages[-CONTEXT_TURNS:]]
    facts = json.dumps(build_facts(case, req.vitals, now), ensure_ascii=False, indent=1)
    convo = json.dumps(turns, ensure_ascii=False, indent=1)
    return system, user_tpl.replace("{{facts}}", facts).replace("{{conversation}}", convo)


def context(case: Case, vitals: VitalSigns | None, now: datetime | None = None) -> AssistantContext:
    """Prompt + minimised facts for an on-device model (GET/POST /api/cases/{id}/assistant/context). The same
    system prompt, user template and build_facts() as answer(): the phone only fills and runs them."""
    now = now or datetime.now(timezone.utc)
    system, user_tpl = load_prompt()
    return AssistantContext(
        prompt_version=PROMPT_VERSION, system_prompt=system, user_template=user_tpl,
        facts=build_facts(case, vitals, now), suggestions_seed=list(NEXT["help"]),
        context_turns=CONTEXT_TURNS, context_turn_chars=CONTEXT_TURN_CHARS, max_reply_chars=MAX_REPLY_CHARS,
        max_suggestions=MAX_SUGGESTIONS, max_suggestion_chars=MAX_SUGGESTION_CHARS)


def _cap(text: str, limit: int) -> str:
    text = text.strip()
    if len(text) <= limit:
        return text
    cut = text[: limit - 1]
    cut = cut[: max(cut.rfind("\n"), cut.rfind(" "))] or cut
    return cut.rstrip() + "…"


def _suggestions(raw: list[str], messages: list[AssistantTurn]) -> list[str]:
    asked = {m.content.strip().lower() for m in messages if m.role == "user"}
    out: list[str] = []
    for s in raw:
        s = " ".join(str(s).split())
        if s and len(s) <= MAX_SUGGESTION_CHARS and s.lower() not in asked and s.lower() not in map(str.lower, out):
            out.append(s)
    return out[:MAX_SUGGESTIONS] or follow_ups(intent_of(messages[-1].content), messages)


def _rules(case: Case, req: AssistantRequest, now: datetime) -> AssistantReply:
    reply, suggestions = rules_reply(case, req.messages, req.vitals, now)
    return AssistantReply(reply=_cap(reply, MAX_REPLY_CHARS), suggestions=suggestions,
                          provider=RULES_PROVIDER, model=RULES_MODEL, is_local=True)


async def answer(case: Case, req: AssistantRequest, provider: LLMProvider,
                 now: datetime | None = None) -> AssistantReply:
    now = now or datetime.now(timezone.utc)
    if provider.name == "mock":
        return _rules(case, req, now)
    t0 = time.perf_counter()
    timeout_s = float(getattr(provider, "timeout_s", DEFAULT_TIMEOUT_S))
    try:
        system, user = build_messages(case, req, now)
        out = await asyncio.wait_for(provider.complete_json(system, user, AssistantLLMOutput), timeout=timeout_s)
        reply = _cap(out.reply, MAX_REPLY_CHARS)
        if not reply:
            raise ValueError("empty reply")
    except Exception as e:  # LLMError, timeout, bad output: the crew still gets a deterministic answer
        log.warning("assistant fallback to rules provider=%s model=%s latency_ms=%d reason=%s",
                    provider.name, provider.model, _ms(t0), type(e).__name__)
        return _rules(case, req, now)
    log.info("assistant answer provider=%s model=%s latency_ms=%d", provider.name, provider.model, _ms(t0))
    return AssistantReply(reply=reply, suggestions=_suggestions(out.suggestions, req.messages),
                          provider=provider.name, model=provider.model, is_local=provider.is_local)


def _ms(t0: float) -> int:
    return int(round((time.perf_counter() - t0) * 1000))
