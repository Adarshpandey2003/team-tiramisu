"""Local speech-to-text with faster-whisper (CTranslate2) + Whisper large-v3-turbo, on the dispatch PC's GPU.

- One model per process, loaded lazily on first use and warmed in a background thread at app startup
  (`warm_in_background`, called from the FastAPI lifespan), so the first call doesn't pay the ~1.6 GB download.
- Device "auto": CUDA if CTranslate2 sees a GPU, else CPU. If CUDA init (or the first GPU inference) fails we fall
  back to CPU and keep the CUDA error in `status()["error"]`.
- Inference is serialised with a lock (one GPU); callers run `transcribe()` in a threadpool.
- PRIVACY: audio is decoded in memory and never written to disk; transcript text and audio are never logged
  (only duration / latency / device).

Windows + GPU: CTranslate2 needs cuBLAS 12 + cuDNN 9 DLLs. The pip wheels `nvidia-cublas-cu12` / `nvidia-cudnn-cu12`
put them under site-packages/nvidia/*/bin, which we register with os.add_dll_directory (and PATH) before importing
ctranslate2.
"""
from __future__ import annotations

import importlib.util
import io
import json
import logging
import os
import re
import sys
import threading
import time
import wave
from functools import lru_cache
from typing import Any

from app.settings import DATA_DIR, settings

logger = logging.getLogger(__name__)
# faster-whisper's own logger is chatty at INFO; keep it quiet so nothing call-related ends up in the log.
logging.getLogger("faster_whisper").setLevel(logging.WARNING)

SAMPLE_RATE = 16_000
MIN_SAMPLES = SAMPLE_RATE // 10            # < 0.1 s of audio -> treat as empty
MAX_PROMPT_CHARS = 200                     # tail of the previous transcript (initial_prompt)
HOTWORD_TOKEN_BUDGET = 150                 # Whisper prompt slot = 223 tokens (448 ctx / 2); rest is for the prompt tail
DEFAULT_HOTWORD_COUNT = 40
MAX_REQUEST_HOTWORDS = 30
LOAD_RETRY_COOLDOWN_S = 30.0


class SttUnavailable(RuntimeError):
    """The model is disabled, not installed, or failed to load (-> HTTP 503)."""


class AudioDecodeError(ValueError):
    """The upload isn't decodable audio (-> HTTP 400)."""


# ---------------------------------------------------------------- Windows CUDA DLLs
_dll_dirs_done = False


def add_cuda_dll_dirs() -> list[str]:
    """Register site-packages/nvidia/*/bin (cuBLAS, cuDNN wheels) as DLL dirs on Windows. Idempotent, no-op elsewhere."""
    global _dll_dirs_done
    if _dll_dirs_done or sys.platform != "win32":
        return []
    _dll_dirs_done = True
    added: list[str] = []
    try:
        spec = importlib.util.find_spec("nvidia")
    except (ImportError, ValueError):
        spec = None
    roots = list(spec.submodule_search_locations or []) if spec else []
    for root in roots:
        try:
            subdirs = sorted(os.listdir(root))
        except OSError:
            continue
        for sub in subdirs:
            bin_dir = os.path.join(root, sub, "bin")
            if os.path.isdir(bin_dir):
                os.add_dll_directory(bin_dir)
                added.append(bin_dir)
    if added:   # some CUDA libs are LoadLibrary'd lazily by name, which only searches PATH
        os.environ["PATH"] = os.pathsep.join(added + [os.environ.get("PATH", "")])
    return added


# ---------------------------------------------------------------- hotwords (place names)
def _clean_place(name: str) -> str:
    name = re.sub(r"\s*\(.*?\)", "", name)                 # "Halle (Saale)" -> "Halle"
    name = re.sub(r"^(Lutherstadt|Stadt)\s+", "", name)     # "Lutherstadt Wittenberg" -> "Wittenberg"
    return name.split("/")[0].strip()                       # "Zerbst/Anhalt" -> "Zerbst"


@lru_cache(maxsize=1)
def default_hotwords() -> tuple[str, ...]:
    """~40 place names: every hospital town first, then the biggest cities/towns from the offline gazetteer."""
    names: list[str] = []
    try:
        hospitals = json.loads((DATA_DIR / "hospitals.json").read_text(encoding="utf-8"))
        names += [h["city"] for h in hospitals if h.get("city")]
    except (OSError, ValueError, KeyError):
        logger.warning("stt: hospitals.json unreadable, no hospital-town hotwords")
    try:
        places = json.loads((DATA_DIR / "places_st.json").read_text(encoding="utf-8"))["places"]
        towns = sorted((p for p in places if p[3] in ("city", "town")), key=lambda p: -(p[4] or 0))
        names += [p[0] for p in towns]
    except (OSError, ValueError, KeyError, IndexError):
        logger.warning("stt: places_st.json unreadable, no town hotwords")
    out: list[str] = []
    for n in names:
        c = _clean_place(n)
        if c and c not in out:
            out.append(c)
        if len(out) >= DEFAULT_HOTWORD_COUNT:
            break
    return tuple(out)


def parse_hotwords(raw: str | None) -> list[str]:
    """Request hotwords: comma/space separated, de-duplicated, capped."""
    if not raw:
        return []
    out: list[str] = []
    for w in re.split(r"[,;\s]+", raw):
        w = w.strip()[:40]
        if w and w not in out:
            out.append(w)
    return out[:MAX_REQUEST_HOTWORDS]


# ---------------------------------------------------------------- audio decoding (in memory only)
def decode_audio_bytes(data: bytes):
    """bytes -> float32 mono 16 kHz numpy array. Fast path for 16 kHz mono PCM16 WAV, else PyAV (webm/ogg/mp3/...)."""
    import numpy as np

    if not data:
        return np.zeros(0, dtype=np.float32)
    if data[:4] == b"RIFF":
        try:
            with wave.open(io.BytesIO(data), "rb") as w:
                if (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getcomptype()) == (1, 2, SAMPLE_RATE, "NONE"):
                    frames = w.readframes(w.getnframes())
                    frames = frames[: len(frames) // 2 * 2]
                    return np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
        except (wave.Error, EOFError):
            pass   # odd WAV variant: let PyAV handle it
    try:
        add_cuda_dll_dirs()
        from faster_whisper.audio import decode_audio
        return decode_audio(io.BytesIO(data), sampling_rate=SAMPLE_RATE)
    except Exception as e:  # noqa: BLE001  (PyAV raises many types: InvalidDataError, IndexError on no stream, ...)
        raise AudioDecodeError(f"could not decode audio ({type(e).__name__})") from None


# ---------------------------------------------------------------- model loading (patched in tests)
def _resolve_device() -> str:
    if settings.whisper_device != "auto":
        return settings.whisper_device
    add_cuda_dll_dirs()
    import ctranslate2
    try:
        return "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    except Exception:  # noqa: BLE001
        return "cpu"


def _compute_type(device: str) -> str:
    ct = settings.whisper_compute_type
    if ct == "auto":
        return "int8_float16" if device == "cuda" else "int8"
    return ct


def _create_model(device: str, compute_type: str) -> Any:
    add_cuda_dll_dirs()
    from faster_whisper import WhisperModel
    return WhisperModel(settings.whisper_model, device=device, compute_type=compute_type)


def _warmup(model: Any) -> None:
    """One tiny inference, so CUDA problems (missing cuBLAS/cuDNN DLLs are only hit here) surface at load time."""
    import numpy as np
    noise = (np.random.default_rng(0).standard_normal(SAMPLE_RATE) * 0.01).astype(np.float32)
    segments, _ = model.transcribe(noise, language="en", beam_size=1, vad_filter=False,
                                   condition_on_previous_text=False, without_timestamps=True)
    for _ in segments:
        pass


# ---------------------------------------------------------------- service
class WhisperService:
    def __init__(self) -> None:
        self._model: Any = None
        self._device: str | None = None
        self._compute_type: str | None = None
        self._error: str | None = None          # last load error (fatal if model is None, informative if CPU fallback)
        self._failed_at: float | None = None
        self._load_lock = threading.Lock()
        self._infer_lock = threading.Lock()
        self._warm_thread: threading.Thread | None = None

    # -- status
    @staticmethod
    def _installed() -> bool:
        return importlib.util.find_spec("faster_whisper") is not None

    def status(self) -> dict:
        loaded = self._model is not None
        if not settings.stt_enabled:
            available, error = False, "STT disabled (STT_ENABLED=false)"
        elif not self._installed():
            available, error = False, "faster-whisper is not installed (pip install -r requirements.txt)"
        else:
            available, error = loaded or self._failed_at is None, self._error
        return {
            "available": available,
            "loaded": loaded,
            "model": settings.whisper_model,
            "device": self._device if loaded else None,
            "compute_type": self._compute_type if loaded else None,
            "language": settings.stt_language,
            "error": error,
        }

    # -- loading
    def ensure_loaded(self) -> Any:
        if self._model is not None:
            return self._model
        if not settings.stt_enabled:
            raise SttUnavailable("STT disabled (STT_ENABLED=false)")
        with self._load_lock:
            if self._model is not None:
                return self._model
            if self._failed_at is not None and time.monotonic() - self._failed_at < LOAD_RETRY_COOLDOWN_S:
                raise SttUnavailable(self._error or "whisper model failed to load")
            self._load()
            if self._model is None:
                raise SttUnavailable(self._error or "whisper model failed to load")
            return self._model

    def _load(self) -> None:
        t0 = time.perf_counter()
        try:
            device = _resolve_device()
        except Exception as e:  # noqa: BLE001  (ctranslate2 import failure etc.)
            self._fail(f"whisper backend unavailable: {type(e).__name__}: {e}")
            return
        attempts = [(device, _compute_type(device))]
        if device == "cuda":
            attempts.append(("cpu", "int8"))
        cuda_error: str | None = None
        for dev, ct in attempts:
            try:
                model = _create_model(dev, ct)
                _warmup(model)
            except Exception as e:  # noqa: BLE001
                msg = f"{type(e).__name__}: {e}"
                logger.warning("stt: loading %s on %s/%s failed: %s", settings.whisper_model, dev, ct, msg)
                if dev == "cuda":
                    cuda_error = msg
                    continue
                self._fail(f"whisper model failed to load on {dev}: {msg}"
                           + (f" (CUDA failed first: {cuda_error})" if cuda_error else ""))
                return
            self._model, self._device, self._compute_type = model, dev, ct
            self._error = f"CUDA init failed, running on CPU: {cuda_error}" if cuda_error else None
            self._failed_at = None
            logger.info("stt: %s loaded on %s/%s in %.1f s", settings.whisper_model, dev, ct, time.perf_counter() - t0)
            return

    def _fail(self, msg: str) -> None:
        self._error, self._failed_at = msg, time.monotonic()
        logger.error("stt: %s", msg)

    def warm_in_background(self) -> threading.Thread | None:
        """Start loading the model in a daemon thread (no-op if disabled, not installed, preload off, or loaded)."""
        if not (settings.stt_enabled and settings.whisper_preload) or self._model is not None or not self._installed():
            return None
        if self._warm_thread is not None and self._warm_thread.is_alive():
            return self._warm_thread

        def run() -> None:
            try:
                self.ensure_loaded()
            except SttUnavailable:
                pass   # already logged; requests get 503 + detail
        self._warm_thread = threading.Thread(target=run, name="whisper-warmup", daemon=True)
        self._warm_thread.start()
        return self._warm_thread

    # -- inference
    def _hotword_string(self, model: Any, request_words: list[str]) -> str | None:
        tok = getattr(model, "hf_tokenizer", None)

        def n_tokens(w: str) -> int:
            if tok is not None:
                try:
                    return len(tok.encode(" " + w + ",", add_special_tokens=False).ids)
                except Exception:  # noqa: BLE001
                    pass
            return len(w) // 3 + 2      # rough upper-ish estimate for German names

        words, used = [], 0
        for w in [*request_words, *default_hotwords()]:
            if w in words:
                continue
            cost = n_tokens(w)
            if used + cost > HOTWORD_TOKEN_BUDGET:
                continue
            words.append(w)
            used += cost
        return ", ".join(words) or None

    def transcribe(self, data: bytes, language: str | None = None, prompt: str | None = None,
                   hotwords: str | None = None) -> dict:
        """Blocking. Returns the /api/stt/transcribe response body (minus nothing). Raises SttUnavailable/AudioDecodeError."""
        t0 = time.perf_counter()
        model = self.ensure_loaded()
        audio = decode_audio_bytes(data)
        duration_s = round(len(audio) / SAMPLE_RATE, 2)
        lang = (language or settings.stt_language or "auto").strip().lower()
        whisper_lang = None if lang == "auto" else lang
        segments_out: list[dict] = []
        detected = whisper_lang or settings.stt_language
        if len(audio) >= MIN_SAMPLES:
            initial_prompt = (prompt or "").strip()[-MAX_PROMPT_CHARS:] or None
            hw = self._hotword_string(model, parse_hotwords(hotwords))
            with self._infer_lock:
                segments, info = model.transcribe(
                    audio,
                    language=whisper_lang,
                    beam_size=settings.whisper_beam_size,
                    vad_filter=True,
                    condition_on_previous_text=False,
                    initial_prompt=initial_prompt,
                    hotwords=hw,
                )
                for s in segments:     # generator: decoding happens here, keep it under the lock
                    t = s.text.strip()
                    if t:
                        segments_out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": t})
            detected = info.language or detected
        latency_ms = int((time.perf_counter() - t0) * 1000)
        logger.info("stt: transcribed %.1f s audio in %d ms on %s (%d segments)",
                    duration_s, latency_ms, self._device, len(segments_out))
        return {
            "text": " ".join(s["text"] for s in segments_out),
            "segments": segments_out,
            "language": detected,
            "duration_s": duration_s,
            "latency_ms": latency_ms,
            "model": settings.whisper_model,
            "device": self._device or "cpu",
            "is_local": True,
        }


service = WhisperService()
