"""Crew case assistant: rule fallback, minimised LLM context, endpoint contract (no network)."""
from datetime import datetime, timedelta, timezone

import pytest

from app.assistant import service as assistant
from app.assistant.models import AssistantLLMOutput, AssistantRequest, AssistantTurn, VitalSigns
from app.assistant.rules import rules_reply
from app.cases.models import Case, CaseTimestamps, Location
from app.llm.base import LLMUnavailableError
from app.llm.factory import get_provider
from app.llm.mock import MockProvider
from app.routing.models import DecideRequest
from app.triage.schema import TriageExtraction
from test_cases_fakes import CREATE_BODY, RACE_7, TC, client, fake_routing, hospital_keys, make_decision  # noqa: F401

NOW = datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc)


def make_case(**kw) -> Case:
    decision = make_decision(DecideRequest(lat=52.85, lng=11.15, race=7))
    base = dict(id="TIB-TEST01", location=Location(lat=52.851234, lng=11.151234, text="Musterweg 1, Salzwedel"),
                address_text="Musterweg 1, 29410 Salzwedel", callback_number="+49 3901 000000",
                extraction=TriageExtraction(stroke_signs={"face": True, "arm": True}, age=74),
                lkw_iso=(NOW - timedelta(minutes=60)).isoformat(), anticoagulants=False, age=74, race_score=7,
                decision=decision, target_hospital_id=decision.recommended_hospital_id,
                timestamps=CaseTimestamps(call=NOW.isoformat()))
    return Case(**{**base, **kw})


def ask(case: Case, q: str, **vitals) -> str:
    reply, _ = rules_reply(case, [AssistantTurn(role="user", content=q)], VitalSigns(**vitals), NOW)
    return reply


def test_rules_answers_match_the_mock():
    case = make_case()
    assert "above 185/110" in ask(case, "BP is 190/100, what now?", sys=190, dia=100)
    assert "Thrombolysis cannot start" in ask(case, "BP is 190/100, what now?", sys=190, dia=100)
    assert "Lower it, carefully" in ask(case, "pressure?", sys=230, dia=100)
    assert "is low: treat it first" in ask(case, "Blood sugar?", sugar=50)
    assert "**Yes, by the clock: 3:30 h left**" in ask(case, "Is thrombolysis still possible?")
    assert "Not by the clock" in ask(make_case(lkw_iso=(NOW - timedelta(hours=5)).isoformat()), "Too late for lysis?")
    hospital = ask(case, "Why this hospital?")
    assert "Universitätsklinikum Magdeburg" in hospital or TC in hospital
    assert "- fake decision for tests" in hospital and "not mine" in hospital


def test_suggestions_skip_questions_already_asked():
    case = make_case()
    turns = [AssistantTurn(role="user", content="Why this hospital?"), AssistantTurn(role="assistant", content="x"),
             AssistantTurn(role="user", content="Is thrombolysis still possible?")]
    _, suggestions = rules_reply(case, turns, None, NOW)
    assert suggestions == ["Which blood pressure is too high for lysis?", "What should I tell the hospital?"]


class FakeLLM:
    name, model, is_local, timeout_s = "fake", "fake-1", False, 5

    def __init__(self, fail: bool = False) -> None:
        self.fail, self.prompts = fail, []

    async def complete_json(self, system, user, schema):
        self.prompts.append(system + user)
        if self.fail:
            raise LLMUnavailableError("fake: down")
        return AssistantLLMOutput(reply="**Magdeburg** was chosen.", suggestions=["Why this hospital?", "Next?"])


async def test_llm_context_is_minimised_and_failures_fall_back():
    case = make_case()
    req = AssistantRequest(messages=[{"role": "user", "content": "Why this hospital?"}], vitals={"sys": 190, "dia": 100})
    llm = FakeLLM()
    out = await assistant.answer(case, req, llm, NOW)
    assert (out.provider, out.reply, out.suggestions) == ("fake", "**Magdeburg** was chosen.", ["Next?"])
    prompt = llm.prompts[0]
    for secret in ("Musterweg", "29410", "3901", "52.85", "11.15", "Salzwedel", '"age": 74'):
        assert secret not in prompt
    assert "above_185_110" in prompt and '"minutes_left": 210' in prompt      # verdicts + windows computed in Python

    out = await assistant.answer(case, req, FakeLLM(fail=True), NOW)
    assert out.provider == "rules" and out.is_local and "Universitätsklinikum" in out.reply


def test_endpoint_404_422_and_mock_happy_path(client, fake_routing):
    client.app.dependency_overrides[get_provider] = MockProvider
    case_id = client.post("/api/cases", json=CREATE_BODY).json()["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    url = f"/api/cases/{case_id}/assistant"
    q = {"role": "user", "content": "BP is 190/100, what now?"}

    assert client.post("/api/cases/TIB-NOPE00/assistant", json={"messages": [q]}).status_code == 404
    for bad in ([], [{"role": "assistant", "content": "hi"}], [q] * 201, [{"role": "user", "content": "x" * 1001}],
                [{"role": "user", "content": "   "}]):
        assert client.post(url, json={"messages": bad}).status_code == 422, bad
    # A long chat (the UI sends the whole conversation) is trimmed to the recent turns, not rejected.
    long_chat = [{"role": "user", "content": "Is thrombolysis still possible?"},
                 {"role": "assistant", "content": "Yes."}] * 15 + [q]
    assert client.post(url, json={"messages": long_chat}).status_code == 200

    resp = client.post(url, json={"messages": [q], "vitals": {"sys": 190, "dia": 100}})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["provider"] == "rules" and body["is_local"] is True and "above 185/110" in body["reply"]
    assert body["suggestions"]
    assert "vitals" not in client.get(f"/api/cases/{case_id}").json()        # vitals are never stored


def test_context_endpoint_gives_prompt_and_minimised_facts(client, fake_routing):
    """GET/POST /assistant/context: what the phone's on-device model gets (same prompt + facts as POST /assistant)."""
    case_id = client.post("/api/cases", json=CREATE_BODY).json()["id"]
    client.post(f"/api/cases/{case_id}/race", json=RACE_7)
    url = f"/api/cases/{case_id}/assistant/context"

    assert client.get("/api/cases/TIB-NOPE00/assistant/context").status_code == 404
    body = client.get(url).json()
    assert body["prompt_version"] == "assistant_v1" and "You never decide" in body["system_prompt"]
    assert "{{facts}}" in body["user_template"] and "{{conversation}}" in body["user_template"]
    assert body["facts"]["race"]["score"] == 7 and body["facts"]["vitals"]["blood_pressure"] is None
    assert body["suggestions_seed"] and body["context_turns"] == 10
    for secret in ("Musterweg", "29410", "3901", "52.85", "11.15", "Salzwedel"):
        assert secret not in str(body["facts"])

    with_vitals = client.post(url, json={"vitals": {"sys": 190, "dia": 100}})
    assert with_vitals.status_code == 200
    assert with_vitals.json()["facts"]["vitals"]["blood_pressure"]["verdict"] == "above_185_110_too_high_to_start_thrombolysis"
    assert client.post(url, json={"vitals": {"sys": 999}}).status_code == 422
