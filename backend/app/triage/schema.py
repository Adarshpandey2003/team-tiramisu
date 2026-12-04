"""CONTRACT — shared triage models. Mirrored in frontend/src/api/types.ts. Change both together."""
from typing import Literal

from pydantic import BaseModel, Field


class StrokeSigns(BaseModel):
    face: bool | None = None
    arm: bool | None = None
    leg: bool | None = None
    speech: bool | None = None
    gaze: bool | None = None
    vision: bool | None = None
    neglect: bool | None = None


class TriageExtraction(BaseModel):
    """What the LLM extracts from the emergency-call transcript. LLM only extracts; Python decides."""
    stroke_signs: StrokeSigns = Field(default_factory=StrokeSigns)
    last_known_well: str | None = None      # as said in the call (ISO time or relative phrase)
    onset_witnessed: bool | None = None
    wake_up_stroke: bool | None = None
    age: int | None = None
    anticoagulants: bool | None = None
    stroke_mimic_hints: list[str] = Field(default_factory=list)  # hypoglycaemia, seizure, migraine...
    location_text: str | None = None              # as heard (speech-to-text spelling)
    location_query: str | None = None             # LLM best guess of the real German address for geocoding
    suggested_next_question: str | None = None  # English, phrased by the LLM


class AskNextItem(BaseModel):
    field: str                     # e.g. "location_text", "last_known_well", "stroke_signs.arm"
    question: str                  # deterministic English fallback question
    priority: int                  # 1 = ask first


class ExtractRequest(BaseModel):
    transcript: str
    now_iso: str | None = None     # client clock, lets Python normalise relative LKW phrases


class ExtractResponse(BaseModel):
    extraction: TriageExtraction
    lkw_iso: str | None = None     # normalised last-known-well (deterministic Python), if resolvable
    ask_next: list[AskNextItem]
    fast_positive: bool            # any face/arm/speech sign true
    provider: str
    model: str
    is_local: bool
    latency_ms: int


class RaceItems(BaseModel):
    """RACE scale. Total 0–9, >= 5 = suspected large-vessel occlusion (LVO)."""
    facial_palsy: Literal[0, 1, 2] = 0
    arm_motor: Literal[0, 1, 2] = 0
    leg_motor: Literal[0, 1, 2] = 0
    head_gaze_deviation: Literal[0, 1] = 0
    aphasia_or_agnosia: Literal[0, 1, 2] = 0   # aphasia if right-sided weakness, agnosia if left-sided
    hemiparesis_side: Literal["left", "right"] | None = None

    @property
    def total(self) -> int:
        return (self.facial_palsy + self.arm_motor + self.leg_motor
                + self.head_gaze_deviation + self.aphasia_or_agnosia)
