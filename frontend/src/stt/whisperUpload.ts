// Local Whisper provider (faster-whisper large-v3-turbo on the backend, /api/stt/transcribe). Phrase-by-phrase:
//   mic -> 16 kHz PCM16 -> energy VAD cuts phrases (pre-roll, ~600 ms pause or 6 s max) -> WAV -> POST, one at a
//   time, in order -> each reply is a final transcript chunk.
// While a phrase is being spoken / transcribed an interim placeholder is shown ("● listening…" / "transcribing…").
// Audio is only sent to our own backend on this machine (is_local), never stored, transcripts are never logged.
//
// Extension point (not implemented): a "live interim" mode would, while `segmenter.inSpeech`, re-transcribe
// `segmenter.snapshot()` every ~1 s through a latest-wins lane when the ordered queue is idle, and emit the text
// as `final: false`. Phrases would still be finalised exactly as below.

import {
  ApiError,
  sttHealth,
  sttTranscribe,
  type SttHealth,
  type SttTranscribeOptions,
  type SttTranscribeResponse,
} from '../api/client'
import { Downsampler, floatToInt16, wavBlob, WHISPER_SAMPLE_RATE } from './audio'
import { openMicCapture, type MicCapture, type MicCaptureOptions } from './micCapture'
import { SttError, type SttHandlers, type SttProvider, type SttText } from './types'
import { OrderedUploadQueue } from './uploadQueue'
import { VadSegmenter, type VadOptions, type VadSegment } from './vad'

export const WHISPER_PROVIDER_NAME = 'Whisper large-v3-turbo · local'
export const INTERIM_LISTENING = '● listening…'
export const INTERIM_TRANSCRIBING = 'transcribing…'
const PROMPT_MAX_CHARS = 200
/** Graceful stop waits this long for queued phrases, then drops the rest. */
const DRAIN_TIMEOUT_MS = 30_000
/** Non-fatal request failures (e.g. one undecodable chunk) in a row before giving up. */
const MAX_CONSECUTIVE_FAILURES = 3

// ---------- live stats for the badge (module-level store; one Whisper session at a time) ----------

export interface WhisperStats {
  /** Server-side latency of the last transcribed phrase. */
  lastLatencyMs: number | null
  /** Round trip (upload + queue wait + inference) of the last phrase. */
  lastRoundTripMs: number | null
  device: string | null
  model: string | null
  /** Phrases waiting or in flight. */
  pending: number
}

const EMPTY_STATS: WhisperStats = { lastLatencyMs: null, lastRoundTripMs: null, device: null, model: null, pending: 0 }
let stats: WhisperStats = EMPTY_STATS
const statListeners = new Set<() => void>()

export const whisperStats = {
  get: (): WhisperStats => stats,
  subscribe(fn: () => void): () => void {
    statListeners.add(fn)
    return () => statListeners.delete(fn)
  },
  set(patch: Partial<WhisperStats>): void {
    stats = { ...stats, ...patch }
    for (const fn of statListeners) fn()
  },
  reset(): void {
    stats = EMPTY_STATS
    for (const fn of statListeners) fn()
  },
}

// ---------- helpers ----------

/** Last ≤ `max` chars of the transcript, starting at a word boundary (Whisper `initial_prompt` context). */
export function promptTail(text: string, max = PROMPT_MAX_CHARS): string {
  const t = text.trim()
  if (t.length <= max) return t
  const cut = t.slice(-max)
  const sp = cut.indexOf(' ')
  return sp >= 0 && sp < cut.length - 1 ? cut.slice(sp + 1) : cut
}

/** Any failure from health / transcribe / mic -> SttError with a message for the call taker. */
export function whisperError(e: unknown): SttError {
  if (e instanceof SttError) return e
  if (e instanceof ApiError) {
    if (e.status === 0) {
      return new SttError('network', 'Local Whisper server not reachable. Is the backend running? Use browser speech or scripted replay.')
    }
    if (e.status === 503) return new SttError('unavailable', `Local Whisper is unavailable: ${e.message}`)
    return new SttError('unknown', `Whisper request failed (HTTP ${e.status}): ${e.message}`)
  }
  if ((e as { name?: string } | null)?.name === 'AbortError') return new SttError('aborted', 'Transcription cancelled.')
  return new SttError('unknown', `Whisper failed: ${(e as Error)?.message ?? String(e)}`)
}

/** Fatal = stop the session (server gone / model gone / mic gone). Everything else skips one phrase. */
export function isFatalWhisperError(e: SttError): boolean {
  return e.code === 'network' || e.code === 'unavailable' || e.code === 'not-allowed' || e.code === 'audio-capture'
}

// ---------- provider ----------

export interface WhisperDeps {
  health: (signal?: AbortSignal) => Promise<SttHealth>
  transcribe: (audio: Blob, opts: SttTranscribeOptions, signal?: AbortSignal) => Promise<SttTranscribeResponse>
  openMic: (opts: MicCaptureOptions) => Promise<MicCapture>
}

export interface WhisperUploadOptions {
  /** Override the server default language ('en' | 'de' | 'auto'). */
  language?: string
  vad?: VadOptions
  deps?: Partial<WhisperDeps>
}

interface Job {
  seg: VadSegment
  queuedAt: number
}

export class WhisperUploadProvider implements SttProvider {
  readonly id = 'whisper' as const
  readonly name = WHISPER_PROVIDER_NAME
  readonly isLocal = true

  private readonly deps: WhisperDeps
  private readonly opts: WhisperUploadOptions
  private session = 0
  private ended = true
  private stopping = false
  private handlers: SttHandlers = {}
  private onText: (t: SttText) => void = () => {}
  private mic: MicCapture | null = null
  private segmenter: VadSegmenter | null = null
  private queue: OrderedUploadQueue<Job, SttTranscribeResponse> | null = null
  private healthAbort: AbortController | null = null
  private drainTimer: ReturnType<typeof setTimeout> | undefined
  private transcript = ''
  private lastInterim = ''
  private failures = 0
  /** Language sent with every phrase (from options, else the server's default). */
  language = 'en'

  constructor(opts: WhisperUploadOptions = {}) {
    this.opts = opts
    this.deps = {
      health: opts.deps?.health ?? sttHealth,
      transcribe: opts.deps?.transcribe ?? sttTranscribe,
      openMic: opts.deps?.openMic ?? openMicCapture,
    }
  }

  async start(onText: (t: SttText) => void, handlers: SttHandlers = {}): Promise<void> {
    this.abort()
    const session = ++this.session
    this.handlers = handlers
    this.onText = onText
    this.ended = false
    this.stopping = false
    this.transcript = ''
    this.lastInterim = ''
    this.failures = 0
    whisperStats.reset()
    const stale = () => session !== this.session

    // 1) Is the local model there? (Fails fast with a clear message instead of recording into the void.)
    let health: SttHealth
    const ac = new AbortController()
    this.healthAbort = ac
    try {
      health = await this.deps.health(ac.signal)
    } catch (e) {
      if (stale()) return
      this.cleanup()
      this.ended = true
      throw whisperError(e)
    } finally {
      if (this.healthAbort === ac) this.healthAbort = null
    }
    if (stale()) return
    if (!health.available) {
      this.cleanup()
      this.ended = true
      throw new SttError('unavailable', `Local Whisper is unavailable${health.error ? `: ${health.error}` : ''}.`)
    }
    this.language = (this.opts.language ?? health.language) || 'en'
    whisperStats.set({ device: health.device, model: health.model })

    // 2) Pipeline: queue <- segmenter <- downsampler <- mic.
    const queue = new OrderedUploadQueue<Job, SttTranscribeResponse>(
      (job, signal) =>
        this.deps.transcribe(
          wavBlob(job.seg.samples, job.seg.sampleRate),
          { language: this.language, prompt: promptTail(this.transcript) || undefined },
          signal,
        ),
      {
        onResult: (job, res) => {
          if (stale()) return
          this.failures = 0
          const text = (res.text ?? '').trim()
          whisperStats.set({
            lastLatencyMs: res.latency_ms,
            lastRoundTripMs: Math.round(performance.now() - job.queuedAt),
            device: res.device || stats.device,
            model: res.model || stats.model,
          })
          if (text) {
            this.transcript = this.transcript ? `${this.transcript} ${text}` : text
            this.lastInterim = ''
            onText({ text, final: true })
          }
        },
        onError: (_job, e) => {
          if (stale()) return 'stop'
          const err = whisperError(e)
          this.failures += 1
          if (isFatalWhisperError(err) || this.failures >= MAX_CONSECUTIVE_FAILURES) {
            queueMicrotask(() => this.fail(session, err))
            return 'stop'
          }
          return 'continue'
        },
        onChange: (pending) => {
          if (stale()) return
          whisperStats.set({ pending })
          this.emitInterim()
          if (pending === 0 && this.stopping) this.finish(session)
        },
      },
    )
    const segmenter = new VadSegmenter(
      { ...this.opts.vad, sampleRate: WHISPER_SAMPLE_RATE },
      {
        onSpeechStart: () => this.emitInterim(),
        onSegment: (seg) => queue.push({ seg, queuedAt: performance.now() }),
        onDiscard: () => this.emitInterim(),
      },
    )
    this.queue = queue
    this.segmenter = segmenter

    // 3) Microphone.
    let downsampler: Downsampler | null = null
    let mic: MicCapture
    try {
      mic = await this.deps.openMic({
        onAudio: (block) => {
          if (stale() || this.stopping || !downsampler) return
          segmenter.push(floatToInt16(downsampler.process(block)))
        },
        onEnded: () => this.fail(session, new SttError('audio-capture', 'The microphone was disconnected.')),
      })
    } catch (e) {
      if (stale()) return
      this.cleanup()
      this.ended = true
      throw whisperError(e)
    }
    if (stale()) {
      mic.close()
      return
    }
    downsampler = new Downsampler(mic.sampleRate, WHISPER_SAMPLE_RATE)
    this.mic = mic
  }

  /**
   * Graceful stop: the mic closes now, the phrase being spoken is still transcribed, queued phrases finish
   * (up to 30 s), then `onEnd`. A second stop() while draining drops the rest immediately.
   */
  stop(): void {
    if (this.ended) return
    if (this.stopping || !this.queue) {
      this.abort()
      return
    }
    const session = this.session
    this.stopping = true
    this.closeMic()
    this.segmenter?.flush()
    this.emitInterim()
    if ((this.queue?.pending ?? 0) === 0) {
      this.finish(session)
      return
    }
    this.drainTimer = setTimeout(() => this.finish(session), DRAIN_TIMEOUT_MS)
  }

  /** Hard stop: close the mic, cancel the request in flight, drop queued phrases, report the end. */
  abort(): void {
    this.session++
    this.cleanup()
    this.end()
  }

  /** Placeholder interim text: what the call taker sees while a phrase is spoken / transcribed. */
  private emitInterim() {
    if (this.ended) return
    const text = this.segmenter?.inSpeech && !this.stopping
      ? INTERIM_LISTENING
      : (this.queue?.pending ?? 0) > 0
        ? INTERIM_TRANSCRIBING
        : ''
    if (text === this.lastInterim) return
    this.lastInterim = text
    this.onText({ text, final: false })
  }

  private fail(session: number, err: SttError) {
    if (session !== this.session || this.ended) return
    this.session++
    this.cleanup()
    this.handlers.onError?.(err)
    this.end()
  }

  private finish(session: number) {
    if (session !== this.session) return
    this.session++
    this.cleanup()
    this.end()
  }

  private closeMic() {
    const mic = this.mic
    this.mic = null
    mic?.close()
  }

  private cleanup() {
    clearTimeout(this.drainTimer)
    this.drainTimer = undefined
    this.healthAbort?.abort()
    this.healthAbort = null
    this.closeMic()
    this.queue?.abort()
    this.queue = null
    this.segmenter = null
    this.stopping = false
    if (stats.pending) whisperStats.set({ pending: 0 })
  }

  private end() {
    if (this.ended) return
    this.ended = true
    if (this.lastInterim) {
      this.lastInterim = ''
      this.onText({ text: '', final: false })
    }
    this.handlers.onEnd?.()
  }
}
