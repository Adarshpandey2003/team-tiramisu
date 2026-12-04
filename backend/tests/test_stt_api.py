"""GET /api/stt/health + POST /api/stt/transcribe with a fake Whisper model (no download, no GPU)."""
from __future__ import annotations

import io
import logging
import math
import struct
import wave
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import stt as stt_api
from app.settings import settings
from app.stt import whisper_local as wl

SECRET = "Mein Vater ist in der Altperverstrasse 14 zusammengebrochen"


def wav_bytes(seconds: float = 2.0, rate: int = 16_000, silent: bool = False) -> bytes:
    n = int(seconds * rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        amp = 0 if silent else 8000
        w.writeframes(b"".join(struct.pack("<h", int(amp * math.sin(2 * math.pi * 440 * i / rate))) for i in range(n)))
    return buf.getvalue()


class FakeModel:
    """Mimics faster_whisper.WhisperModel.transcribe: (segment generator, info)."""

    def __init__(self, text: str = SECRET) -> None:
        self.text = text
        self.calls: list[dict] = []

    def transcribe(self, audio, **kw):
        self.calls.append({**kw, "n_samples": len(audio)})
        segs = [SimpleNamespace(start=0.0, end=1.234, text=f" {self.text} ")] if self.text else []
        return iter(segs), SimpleNamespace(language=kw.get("language") or "de", duration=len(audio) / 16000)


@pytest.fixture
def fake(monkeypatch):
    model = FakeModel()
    created: list[tuple[str, str]] = []

    def create(device, compute_type):
        created.append((device, compute_type))
        return model

    monkeypatch.setattr(wl, "_resolve_device", lambda: "cuda")
    monkeypatch.setattr(wl, "_create_model", create)
    monkeypatch.setattr(settings, "stt_enabled", True)
    monkeypatch.setattr(settings, "whisper_compute_type", "auto")
    monkeypatch.setattr(wl.WhisperService, "_installed", staticmethod(lambda: True))
    svc = wl.WhisperService()
    monkeypatch.setattr(stt_api, "service", svc)
    model.created = created
    model.svc = svc
    return model


@pytest.fixture
def client():
    a = FastAPI()
    a.include_router(stt_api.router, prefix="/api/stt")
    return TestClient(a)


def post(client, data: bytes, **form):
    return client.post("/api/stt/transcribe", files={"file": ("chunk.wav", data, "audio/wav")}, data=form)


def test_health_before_load(client, fake):
    h = client.get("/api/stt/health").json()
    assert h == {"available": True, "loaded": False, "model": settings.whisper_model, "device": None,
                 "compute_type": None, "language": settings.stt_language, "error": None}
    assert fake.created == []   # health never triggers a load


def test_transcribe_contract_shape(client, fake):
    r = post(client, wav_bytes(2.0), language="de")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"text", "segments", "language", "duration_s", "latency_ms", "model", "device", "is_local"}
    assert body["text"] == SECRET
    assert body["segments"] == [{"start": 0.0, "end": 1.23, "text": SECRET}]
    assert body["language"] == "de"
    assert body["duration_s"] == 2.0
    assert isinstance(body["latency_ms"], int) and body["latency_ms"] >= 0
    assert body["model"] == settings.whisper_model
    assert body["device"] == "cuda"
    assert body["is_local"] is True
    assert fake.created == [("cuda", "int8_float16")]

    h = client.get("/api/stt/health").json()
    assert h["loaded"] is True and h["device"] == "cuda" and h["compute_type"] == "int8_float16"


def test_model_loaded_once(client, fake):
    for _ in range(3):
        assert post(client, wav_bytes(1.0)).status_code == 200
    assert len(fake.created) == 1


@pytest.mark.parametrize("data", [b"", wav_bytes(0.0), wav_bytes(0.05)])
def test_empty_audio_is_empty_text(client, fake, data):
    r = post(client, data)
    assert r.status_code == 200
    body = r.json()
    assert body["text"] == "" and body["segments"] == []
    assert [c for c in fake.calls if c.get("vad_filter")] == []   # model not run on empty audio (only warm-up)


def test_silent_audio_is_empty_text(client, fake):
    fake.text = ""        # what VAD + Whisper give for silence: no segments
    r = post(client, wav_bytes(1.5, silent=True))
    assert r.status_code == 200 and r.json()["text"] == "" and r.json()["segments"] == []


def test_too_large_413(client, fake):
    r = post(client, b"\0" * (10 * 1024 * 1024 + 1))
    assert r.status_code == 413
    assert fake.created == []


def test_bad_language_422(client, fake):
    assert post(client, wav_bytes(1.0), language="english; drop").status_code == 422


def test_options_passed_through(client, fake):
    prompt = "x" * 300 + " Patient kann nicht sprechen."
    r = post(client, wav_bytes(1.0), language="de", prompt=prompt, hotwords="Altperverstrasse, Perver  Brietz")
    assert r.status_code == 200
    kw = fake.calls[-1]
    assert kw["language"] == "de"
    assert kw["vad_filter"] is True
    assert kw["condition_on_previous_text"] is False
    assert kw["beam_size"] == settings.whisper_beam_size
    assert kw["initial_prompt"] == prompt[-wl.MAX_PROMPT_CHARS:]
    hw = kw["hotwords"].split(", ")
    assert hw[:3] == ["Altperverstrasse", "Perver", "Brietz"]   # request words first
    assert "Magdeburg" in hw and "Halle" in hw                    # then default towns
    assert kw["n_samples"] == 16_000


def test_auto_language_and_default(client, fake):
    post(client, wav_bytes(1.0), language="auto")
    assert fake.calls[-1]["language"] is None
    post(client, wav_bytes(1.0))
    assert fake.calls[-1]["language"] == settings.stt_language


def test_503_when_model_cannot_load(client, fake, monkeypatch):
    def boom(device, compute_type):
        raise RuntimeError(f"no model on {device}")
    monkeypatch.setattr(wl, "_create_model", boom)
    r = post(client, wav_bytes(1.0))
    assert r.status_code == 503
    assert "no model on cpu" in r.json()["detail"]
    h = client.get("/api/stt/health").json()
    assert h["available"] is False and h["loaded"] is False and "no model" in h["error"]


def test_503_when_disabled(client, fake, monkeypatch):
    monkeypatch.setattr(settings, "stt_enabled", False)
    assert post(client, wav_bytes(1.0)).status_code == 503
    h = client.get("/api/stt/health").json()
    assert h["available"] is False and "STT_ENABLED" in h["error"]


def test_cuda_failure_falls_back_to_cpu(client, fake, monkeypatch):
    model = fake

    def create(device, compute_type):
        if device == "cuda":
            raise RuntimeError("Library cublas64_12.dll is not found")
        return model
    monkeypatch.setattr(wl, "_create_model", create)
    r = post(client, wav_bytes(1.0))
    assert r.status_code == 200 and r.json()["device"] == "cpu"
    h = client.get("/api/stt/health").json()
    assert h["available"] and h["device"] == "cpu" and h["compute_type"] == "int8" and "cublas" in h["error"]


def test_undecodable_audio_400(client, fake):
    pytest.importorskip("faster_whisper")
    r = post(client, b"this is not audio at all" * 10)
    assert r.status_code == 400


def test_no_transcript_or_prompt_in_logs(client, fake, caplog):
    caplog.set_level(logging.DEBUG)
    r = post(client, wav_bytes(1.0), prompt="Vorher sagte der Anrufer: Schlaganfall", hotwords="Geheimweg")
    assert r.status_code == 200 and r.json()["text"] == SECRET
    log = caplog.text
    assert "transcribed 1.0 s audio" in log and "cuda" in log
    for secret in (SECRET, "Altperverstrasse", "Schlaganfall", "Geheimweg"):
        assert secret not in log


def test_default_hotwords():
    words = wl.default_hotwords()
    assert 30 <= len(words) <= wl.DEFAULT_HOTWORD_COUNT
    assert len(set(words)) == len(words)
    assert {"Magdeburg", "Halle", "Stendal", "Wittenberg"} <= set(words)
    assert not any("(" in w or "/" in w for w in words)


def test_parse_hotwords():
    assert wl.parse_hotwords(None) == []
    assert wl.parse_hotwords(" Perver, Brietz;Perver\nChüden ") == ["Perver", "Brietz", "Chüden"]
    assert len(wl.parse_hotwords(",".join(f"w{i}" for i in range(100)))) == wl.MAX_REQUEST_HOTWORDS
