"""CONTRACT — crew case assistant models. Mirrored in frontend/src/api/types.ts (AssistantTurn, AssistantRequest,
AssistantReply, VitalSigns). Change both together."""
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

MAX_TURNS = 20
MAX_TURN_CHARS = 1000
MAX_REQUEST_TURNS = 200   # abuse guard; longer chats are trimmed to the last MAX_TURNS, not rejected


class VitalSigns(BaseModel):
    """Vitals typed on the crew's tablet. Missing = not taken. Used for one answer only, never stored on the case."""
    sugar: float | None = Field(default=None, ge=0, le=2000)   # mg/dL
    spo2: float | None = Field(default=None, ge=0, le=100)     # %
    sys: float | None = Field(default=None, ge=0, le=400)      # mmHg
    dia: float | None = Field(default=None, ge=0, le=300)      # mmHg


class AssistantTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=MAX_TURN_CHARS)


class AssistantRequest(BaseModel):
    messages: list[AssistantTurn] = Field(min_length=1, max_length=MAX_TURNS)   # oldest first, last MAX_TURNS kept
    vitals: VitalSigns | None = None

    @model_validator(mode="before")
    @classmethod
    def _keep_recent_turns(cls, data: object) -> object:
        """The UI sends the whole conversation; keep the most recent MAX_TURNS instead of rejecting long chats.
        A hard cap still rejects absurd payloads (abuse guard)."""
        if isinstance(data, dict) and isinstance(data.get("messages"), list):
            msgs = data["messages"]
            if len(msgs) > MAX_REQUEST_TURNS:
                raise ValueError(f"at most {MAX_REQUEST_TURNS} turns per request")
            if len(msgs) > MAX_TURNS:
                data = {**data, "messages": msgs[-MAX_TURNS:]}
        return data

    @model_validator(mode="after")
    def _last_is_question(self) -> "AssistantRequest":
        if self.messages[-1].role != "user" or not self.messages[-1].content.strip():
            raise ValueError("the last message must be a non-empty 'user' turn (the crew's question)")
        return self


class AssistantReply(BaseModel):
    reply: str                       # Markdown
    suggestions: list[str]           # follow-up questions the crew can tap
    provider: str                    # LLM provider, or "rules" for the deterministic fallback
    model: str
    is_local: bool


class AssistantLLMOutput(BaseModel):
    """What the LLM must return (app/llm/prompts/assistant_v1.md)."""
    reply: str = Field(min_length=1)
    suggestions: list[str] = Field(default_factory=list)


class AssistantContextRequest(BaseModel):
    """POST /api/cases/{id}/assistant/context: the phone's vitals, so their verdicts are computed in Python too.
    Used for this response only, never stored, never logged (a POST body stays out of the access log)."""
    vitals: VitalSigns | None = None


class AssistantContext(BaseModel):
    """Everything an on-device model (MedGemma on the crew's phone) needs to answer like POST /assistant does:
    the same system prompt, user template and minimised deterministic facts. The phone fills `{{facts}}` (`facts` as
    JSON) and `{{conversation}}` (JSON of the last `context_turns` turns, each capped at
    `context_turn_chars`) into `user_template` and parses the model's `{reply, suggestions}` JSON."""
    prompt_version: str
    system_prompt: str
    user_template: str
    facts: dict[str, Any]
    suggestions_seed: list[str]      # first questions to offer (same as the rules fallback's "help" follow-ups)
    context_turns: int
    context_turn_chars: int
    max_reply_chars: int
    max_suggestions: int
    max_suggestion_chars: int
