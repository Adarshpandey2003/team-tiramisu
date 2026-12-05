"""Case lifecycle endpoints (docs/api-contract.md). Business logic lives in app.cases.service."""
from collections.abc import Awaitable
from typing import TypeVar

from fastapi import APIRouter, Depends, HTTPException

from app.assistant import service as assistant
from app.assistant.models import AssistantContext, AssistantContextRequest, AssistantReply, AssistantRequest
from app.cases import service
from app.cases.models import (Case, CreateCaseRequest, DispatchRequest, PrealertRequest, RaceRequest,
                              RelayRecord, StatusRequest, UpdateCaseRequest)
from app.llm.base import LLMProvider
from app.llm.factory import get_provider

router = APIRouter()
T = TypeVar("T")


async def _call(op: Awaitable[T]) -> T:
    """Map service errors to HTTP status codes."""
    try:
        return await op
    except service.Forbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from None
    except service.CaseNotFound as exc:
        raise HTTPException(status_code=404, detail=f"case {exc.args[0]} not found") from None
    except service.CaseConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    except service.InvalidRequest as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


@router.get("", response_model=list[Case])
async def list_cases(unit_id: str | None = None) -> list[Case]:
    """Dispatch: all cases. Ambulance: pass ?unit_id= to get only its own cases (server-side filter)."""
    return await service.list_cases(unit_id)


@router.post("", response_model=Case)
async def create_case(req: CreateCaseRequest) -> Case:
    return await _call(service.create_case(req))


@router.get("/{case_id}", response_model=Case)
async def get_case(case_id: str) -> Case:
    return await _call(service.get_case(case_id))


@router.patch("/{case_id}", response_model=Case)
async def update_case(case_id: str, req: UpdateCaseRequest) -> Case:
    """Correct lkw_iso / anticoagulants / age / location (explicit null = unknown) and re-decide."""
    return await _call(service.update_case(case_id, req))


@router.post("/{case_id}/dispatch", response_model=Case)
async def dispatch_case(case_id: str, req: DispatchRequest) -> Case:
    return await _call(service.dispatch_case(case_id, req.unit_id))


@router.post("/{case_id}/race", response_model=Case)
async def record_race(case_id: str, req: RaceRequest) -> Case:
    return await _call(service.record_race(case_id, req))


@router.post("/{case_id}/prealert", response_model=RelayRecord)
async def send_prealert(case_id: str, req: PrealertRequest | None = None) -> RelayRecord:
    return await _call(service.send_prealert(case_id, req.hospital_id if req else None))


@router.post("/{case_id}/status", response_model=Case)
async def update_status(case_id: str, req: StatusRequest) -> Case:
    return await _call(service.update_status(case_id, req))


@router.post("/{case_id}/assistant", response_model=AssistantReply)
async def ask_assistant(case_id: str, req: AssistantRequest,
                        provider: LLMProvider = Depends(get_provider)) -> AssistantReply:
    """Crew case assistant: answers the last question from minimised case facts. Messages and vitals are used for
    this answer only (never stored, never logged). Falls back to deterministic rules if the LLM fails."""
    case = await _call(service.get_case(case_id))
    return await assistant.answer(case, req, provider)


@router.get("/{case_id}/assistant/context", response_model=AssistantContext)
async def assistant_context(case_id: str) -> AssistantContext:
    """For an on-device model (the crew phone's MedGemma): the assistant's system prompt, user template and the same
    minimised deterministic facts POST /assistant gives the LLM (no address, callback number or coordinates).
    Without vitals; POST the same path with `{vitals}` to get their verdicts too."""
    case = await _call(service.get_case(case_id))
    return assistant.context(case, None)


@router.post("/{case_id}/assistant/context", response_model=AssistantContext)
async def assistant_context_with_vitals(case_id: str, req: AssistantContextRequest) -> AssistantContext:
    """As GET, with the phone's vitals in the body (used for this response only: never stored, never logged)."""
    case = await _call(service.get_case(case_id))
    return assistant.context(case, req.vitals)


@router.delete("/{case_id}")
async def erase_case(case_id: str) -> dict:
    return await service.erase_case(case_id)
