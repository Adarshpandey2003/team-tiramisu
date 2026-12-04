"""POST /api/triage/extract: call transcript -> extraction + deterministic ask-next list."""
from fastapi import APIRouter, Depends

from app.llm.base import LLMProvider
from app.llm.factory import get_provider
from app.triage.extractor import extract
from app.triage.schema import ExtractRequest, ExtractResponse

router = APIRouter()


@router.post("/extract", response_model=ExtractResponse)
async def extract_endpoint(req: ExtractRequest, provider: LLMProvider = Depends(get_provider)) -> ExtractResponse:
    # Transcript is processed in memory only and never logged or stored here.
    return await extract(req.transcript, provider, req.now_iso)
