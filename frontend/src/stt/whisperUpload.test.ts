import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, sttTranscribe, type SttHealth } from '../api/client'
import type { MicCapture, MicCaptureOptions } from './micCapture'
import { micError } from './micCapture'
import { SttError, type SttText } from './types'
import {
  INTERIM_LISTENING,
  INTERIM_TRANSCRIBING,
  promptTail,
  whisperError,
  whisperStats,
  WhisperUploadProvider,
} from './whisperUpload'

const tick = () => new Promise((r) => setTimeout(r, 0))
async function settle(n = 5) {
  for (let i = 0; i < n; i++) await tick()
}

const HEALTH: SttHealth = {
  available: true,
  loaded: true,
  model: 'large-v3-turbo',
  device: 'cuda',
  compute_type: 'float16',
  language: 'en',
  error: null,
}

// ---------- fake backend (global fetch) ----------

interface Upload {
  file: Blob
  language: string | null
  prompt: string | null
  signal: AbortSignal | undefined
  respond: (status: number, body: unknown) => void
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function fakeBackend(health: SttHealth | 'offline' = HEALTH) {
  const uploads: Upload[] = []
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === '/api/stt/health') {
      if (health === 'offline') throw new TypeError('Failed to fetch')
      return json(200, health)
    }
    if (url === '/api/stt/transcribe') {
      const form = init.body as FormData
      return new Promise<Response>((resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        uploads.push({
          file: form.get('file') as Blob,
          language: form.get('language') as string | null,
          prompt: form.get('prompt') as string | null,
          signal: init.signal ?? undefined,
          respond: (status, body) => resolve(json(status, body)),
        })
      })
    }
    return json(404, { detail: 'not found' })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { uploads, fetchMock }
}

const ok = (text: string, latency = 321) => ({
  text,
  segments: [{ start: 0, end: 1, text }],
  language: 'en',
  duration_s: 1,
  latency_ms: latency,
  model: 'large-v3-turbo',
  device: 'cuda',
  is_local: true,
})

// ---------- fake microphone (48 kHz) ----------

function fakeMic() {
  const state = { onAudio: null as ((b: Float32Array) => void) | null, onEnded: null as (() => void) | null, closed: 0 }
  const openMic = vi.fn(async (o: MicCaptureOptions): Promise<MicCapture> => {
    state.onAudio = o.onAudio
    state.onEnded = o.onEnded ?? null
    return { sampleRate: 48000, mode: 'worklet', close: () => void state.closed++ }
  })
  const play = (pcm: Float32Array) => {
    for (let off = 0; off < pcm.length; off += 2048) state.onAudio?.(pcm.subarray(off, off + 2048))
  }
  return { state, openMic, play }
}

const tone = (ms: number, amp = 0.3) =>
  Float32Array.from({ length: (48000 * ms) / 1000 }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / 48000))
const silence = (ms: number) => new Float32Array((48000 * ms) / 1000)
/** One spoken phrase followed by a pause long enough to end it. */
const phrase = (ms = 800) => {
  const a = tone(ms)
  const b = silence(800)
  const out = new Float32Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

function collector() {
  const texts: SttText[] = []
  const errors: SttError[] = []
  let ends = 0
  return {
    texts,
    errors,
    ends: () => ends,
    finals: () => texts.filter((t) => t.final).map((t) => t.text),
    interims: () => texts.filter((t) => !t.final).map((t) => t.text),
    onText: (t: SttText) => void texts.push(t),
    handlers: { onError: (e: SttError) => void errors.push(e), onEnd: () => void ends++ },
  }
}

beforeEach(() => whisperStats.reset())
afterEach(() => vi.unstubAllGlobals())

describe('WhisperUploadProvider', () => {
  it('is the local Whisper provider', () => {
    const p = new WhisperUploadProvider()
    expect(p.id).toBe('whisper')
    expect(p.isLocal).toBe(true)
    expect(p.name).toBe('Whisper large-v3-turbo · local')
  })

  it('uploads each phrase as 16 kHz WAV, in order, with the transcript tail as prompt', async () => {
    const be = fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    await p.start(c.onText, c.handlers)
    expect(mic.openMic).toHaveBeenCalledOnce()

    mic.play(phrase())
    expect(c.interims()).toContain(INTERIM_LISTENING)
    mic.play(phrase())
    await settle()
    // two phrases recorded, only the first is in flight
    expect(be.uploads).toHaveLength(1)
    expect(c.interims().at(-1)).toBe(INTERIM_TRANSCRIBING)
    expect(whisperStats.get().pending).toBe(2)

    const wav = new DataView(await be.uploads[0].file.arrayBuffer())
    expect(String.fromCharCode(wav.getUint8(0), wav.getUint8(1), wav.getUint8(2), wav.getUint8(3))).toBe('RIFF')
    expect(wav.getUint32(24, true)).toBe(16000)
    expect(be.uploads[0].language).toBe('en')
    expect(be.uploads[0].prompt).toBeNull() // nothing transcribed yet

    be.uploads[0].respond(200, ok('My husband collapsed.', 250))
    await settle()
    expect(c.finals()).toEqual(['My husband collapsed.'])
    expect(be.uploads).toHaveLength(2)
    expect(be.uploads[1].prompt).toBe('My husband collapsed.')

    be.uploads[1].respond(200, ok('He cannot move his arm.', 180))
    await settle()
    expect(c.finals()).toEqual(['My husband collapsed.', 'He cannot move his arm.'])
    expect(whisperStats.get()).toMatchObject({ lastLatencyMs: 180, device: 'cuda', pending: 0 })
    // last event is the final text (a final replaces the interim placeholder in useSpeech); no new placeholder
    expect(c.texts.at(-1)).toEqual({ text: 'He cannot move his arm.', final: true })

    p.stop()
    expect(mic.state.closed).toBe(1)
    expect(c.ends()).toBe(1)
    expect(c.errors).toEqual([])
  })

  it('drops silent replies (text "") and short noises without uploading', async () => {
    const be = fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    await p.start(c.onText, c.handlers)
    mic.play(phrase(200)) // < 400 ms of speech: never sent
    await settle()
    expect(be.uploads).toHaveLength(0)
    mic.play(phrase())
    await settle()
    be.uploads[0].respond(200, ok(''))
    await settle()
    expect(c.finals()).toEqual([])
    p.stop()
    expect(c.ends()).toBe(1)
  })

  it('stop() closes the mic at once, still transcribes the open phrase, then ends', async () => {
    const be = fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    await p.start(c.onText, c.handlers)
    mic.play(tone(900)) // still speaking
    p.stop()
    expect(mic.state.closed).toBe(1)
    await settle()
    expect(be.uploads).toHaveLength(1)
    expect(c.ends()).toBe(0)
    be.uploads[0].respond(200, ok('Last words.'))
    await settle()
    expect(c.finals()).toEqual(['Last words.'])
    expect(c.ends()).toBe(1)
  })

  it('abort() (or a second stop) cancels the request in flight and drops queued phrases', async () => {
    const be = fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    await p.start(c.onText, c.handlers)
    mic.play(phrase())
    mic.play(phrase())
    await settle()
    p.stop() // draining
    p.stop() // impatient: drop the rest
    expect(be.uploads[0].signal?.aborted).toBe(true)
    await settle()
    expect(be.uploads).toHaveLength(1)
    expect(c.finals()).toEqual([])
    expect(c.ends()).toBe(1)
    expect(c.interims().at(-1)).toBe('')
  })

  it('stop() while checking the server never opens the mic', async () => {
    fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    const started = p.start(c.onText, c.handlers)
    p.stop()
    await started
    expect(mic.openMic).not.toHaveBeenCalled()
    expect(c.ends()).toBe(1)
  })
})

describe('Whisper error mapping', () => {
  it('backend offline -> network error on start, mic untouched', async () => {
    fakeBackend('offline')
    const mic = fakeMic()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    const err = await p.start(() => {}).catch((e) => e)
    expect(err).toBeInstanceOf(SttError)
    expect(err.code).toBe('network')
    expect(err.message).toMatch(/not reachable/)
    expect(mic.openMic).not.toHaveBeenCalled()
  })

  it('model unavailable -> clear message from /api/stt/health', async () => {
    fakeBackend({ ...HEALTH, available: false, loaded: false, device: null, error: 'faster-whisper is not installed' })
    const mic = fakeMic()
    const err = await new WhisperUploadProvider({ deps: { openMic: mic.openMic } }).start(() => {}).catch((e) => e)
    expect(err.code).toBe('unavailable')
    expect(err.message).toContain('faster-whisper is not installed')
    expect(mic.openMic).not.toHaveBeenCalled()
  })

  it('mic denied / missing -> not-allowed / audio-capture', async () => {
    fakeBackend()
    for (const [name, code] of [
      ['NotAllowedError', 'not-allowed'],
      ['NotFoundError', 'audio-capture'],
      ['NotReadableError', 'audio-capture'],
    ] as const) {
      const p = new WhisperUploadProvider({
        deps: { openMic: () => Promise.reject(micError(new DOMException('x', name))) },
      })
      const err = await p.start(() => {}).catch((e) => e)
      expect(err.code).toBe(code)
    }
  })

  it('503 during a call -> onError("unavailable") + onEnd, mic closed', async () => {
    const be = fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    await p.start(c.onText, c.handlers)
    mic.play(phrase())
    await settle()
    be.uploads[0].respond(503, { detail: 'speech-to-text unavailable: CUDA out of memory' })
    await settle()
    expect(c.errors).toHaveLength(1)
    expect(c.errors[0].code).toBe('unavailable')
    expect(c.errors[0].message).toContain('CUDA out of memory')
    expect(c.ends()).toBe(1)
    expect(mic.state.closed).toBe(1)
  })

  it('a single bad chunk (400) is skipped; the next phrase still works', async () => {
    const be = fakeBackend()
    const mic = fakeMic()
    const c = collector()
    const p = new WhisperUploadProvider({ deps: { openMic: mic.openMic } })
    await p.start(c.onText, c.handlers)
    mic.play(phrase())
    mic.play(phrase())
    await settle()
    be.uploads[0].respond(400, { detail: 'could not decode audio' })
    await settle()
    be.uploads[1].respond(200, ok('Second phrase.'))
    await settle()
    expect(c.errors).toEqual([])
    expect(c.finals()).toEqual(['Second phrase.'])
    p.abort()
  })

  it('mic unplugged mid-call -> audio-capture error', async () => {
    fakeBackend()
    const mic = fakeMic()
    const c = collector()
    await new WhisperUploadProvider({ deps: { openMic: mic.openMic } }).start(c.onText, c.handlers)
    mic.state.onEnded?.()
    expect(c.errors[0]?.code).toBe('audio-capture')
    expect(c.ends()).toBe(1)
  })

  it('whisperError maps ApiError statuses', () => {
    expect(whisperError(new ApiError(0, 'Backend not reachable', null)).code).toBe('network')
    expect(whisperError(new ApiError(503, 'x', null)).code).toBe('unavailable')
    expect(whisperError(new ApiError(500, 'boom', null)).message).toContain('HTTP 500')
    expect(whisperError(new DOMException('a', 'AbortError')).code).toBe('aborted')
  })

  it('sttTranscribe posts multipart and throws ApiError(503) with the server detail', async () => {
    const be = fakeBackend()
    const pending = sttTranscribe(new Blob(['x']), { language: 'de', prompt: 'tail' })
    await tick()
    expect(be.uploads[0].language).toBe('de')
    expect(be.uploads[0].prompt).toBe('tail')
    be.uploads[0].respond(503, { detail: 'speech-to-text unavailable: model missing' })
    const err = await pending.catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(503)
    expect(err.message).toBe('speech-to-text unavailable: model missing')
  })
})

describe('promptTail', () => {
  it('keeps short transcripts and cuts long ones at a word boundary to ≤ 200 chars', () => {
    expect(promptTail('  short  ')).toBe('short')
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ')
    const t = promptTail(long)
    expect(t.length).toBeLessThanOrEqual(200)
    expect(long.endsWith(t)).toBe(true)
    expect(t.startsWith('word')).toBe(true)
  })
})
