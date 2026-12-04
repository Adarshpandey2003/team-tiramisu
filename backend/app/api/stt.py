"""Local speech-to-text (faster-whisper, Whisper large-v3-turbo) for the `whisper` STT provider in the browser.

GET  /api/stt/health      -> SttHealth (no model load is triggered)
POST /api/stt/transcribe  -> multipart: file (audio chunk, 16 kHz mono PCM16 WAV or webm/ogg), optional
                             language ("en"|"de"|"auto"), prompt (previous transcript tail), hotwords
PRIVACY: audio is processed in memory on this machine and never stored; transcript text is never logged.
"""
from __future__ import annotations

import re

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.stt.whisper_local import AudioDecodeError, SttUnavailable, service

router = APIRouter()

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
_LANG_RE = re.compile(r"^(auto|[a-z]{2,3})$")


class SttHealth(BaseModel):
    available: bool
    loaded: bool
    model: str
    device: str | None = None
    compute_type: str | None = None
    language: str
    error: str | None = None


class SttSegment(BaseModel):
    start: float
    end: float
    text: str


class SttTranscribeResponse(BaseModel):
    text: str
    segments: list[SttSegment]
    language: str
    duration_s: float
    latency_ms: int
    model: str
    device: str
    is_local: bool = True


@router.get("/health", response_model=SttHealth)
def stt_health() -> SttHealth:
    return SttHealth(**service.status())


@router.post("/transcribe", response_model=SttTranscribeResponse)
async def stt_transcribe(
    file: UploadFile = File(...),
    language: str | None = Form(None),
    prompt: str | None = Form(None),
    hotwords: str | None = Form(None),
) -> SttTranscribeResponse:
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="audio chunk larger than 10 MB")
    lang = (language or "").strip().lower() or None
    if lang is not None and not _LANG_RE.match(lang):
        raise HTTPException(status_code=422, detail="language must be 'auto' or an ISO code like 'en' / 'de'")
    try:
        result = await run_in_threadpool(service.transcribe, data, lang, prompt, hotwords)
    except SttUnavailable as e:
        raise HTTPException(status_code=503, detail=f"speech-to-text unavailable: {e}") from None
    except AudioDecodeError as e:
        raise HTTPException(status_code=400, detail=str(e)) from None
    return SttTranscribeResponse(**result)
