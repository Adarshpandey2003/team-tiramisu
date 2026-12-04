// Web Speech API provider (default, P0). Chrome/Edge only.
// - lang en-US, continuous, interimResults
// - auto-restart in `onend` while active (Chrome stops after silence or ~60 s)
// - on-device ("processLocally") recognition when the browser has English installed -> isLocal = true.
//   Otherwise audio goes to the browser vendor's cloud: dev only, synthetic calls, badge says "cloud".
// Transcripts are never logged.

import { SttError, type SttErrorCode, type SttHandlers, type SttProvider, type SttText } from './types'

// Minimal structural types: lib.dom ships the event types but not the (still prefixed) constructor.
interface RecognitionAlternative {
  transcript: string
}
interface RecognitionResult {
  readonly isFinal: boolean
  readonly length: number
  [index: number]: RecognitionAlternative
}
interface RecognitionResultEvent {
  readonly resultIndex: number
  readonly results: { readonly length: number; [index: number]: RecognitionResult }
}
interface RecognitionErrorEvent {
  readonly error: string
  readonly message?: string
}
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  processLocally?: boolean
  mode?: string
  onresult: ((e: RecognitionResultEvent) => void) | null
  onerror: ((e: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type AvailabilityStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable'
interface RecognitionCtor {
  new (): Recognition
  // Current spec (Chrome 139+): on-device availability / install.
  available?: (opts: { langs: string[]; processLocally: boolean }) => Promise<AvailabilityStatus>
  install?: (opts: { langs: string[]; processLocally: boolean }) => Promise<boolean>
  // Earlier draft of the same API.
  availableOnDevice?: (lang: string) => Promise<AvailabilityStatus>
  installOnDevice?: (lang: string) => Promise<boolean>
}

export const SPEECH_LANG = 'en-US'

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function isBrowserSpeechSupported(): boolean {
  return getCtor() !== null
}

export type OnDeviceStatus = AvailabilityStatus | 'unsupported'

/** Is on-device English recognition available in this browser (no audio leaves the machine)? */
export async function probeOnDevice(lang = SPEECH_LANG): Promise<OnDeviceStatus> {
  const Ctor = getCtor()
  if (!Ctor) return 'unsupported'
  try {
    if (typeof Ctor.available === 'function') return await Ctor.available({ langs: [lang], processLocally: true })
    if (typeof Ctor.availableOnDevice === 'function') return await Ctor.availableOnDevice(lang)
  } catch {
    return 'unavailable'
  }
  return 'unsupported'
}

/** Ask the browser to download the on-device English model (needs a user gesture). */
export async function installOnDevice(lang = SPEECH_LANG): Promise<boolean> {
  const Ctor = getCtor()
  if (!Ctor) return false
  try {
    if (typeof Ctor.install === 'function') return await Ctor.install({ langs: [lang], processLocally: true })
    if (typeof Ctor.installOnDevice === 'function') return await Ctor.installOnDevice(lang)
  } catch {
    return false
  }
  return false
}

const FATAL: Record<string, { code: SttErrorCode; message: string }> = {
  'not-allowed': { code: 'not-allowed', message: 'Microphone access was denied. Allow the mic for this site or use scripted replay.' },
  'service-not-allowed': {
    code: 'not-allowed',
    message: 'The browser does not allow speech recognition here (needs Chrome/Edge on localhost or https).',
  },
  'audio-capture': { code: 'audio-capture', message: 'No microphone found.' },
  network: { code: 'network', message: 'Speech service not reachable (cloud recognition needs internet). Use scripted replay.' },
  'language-not-supported': { code: 'language-not-supported', message: 'English (en-US) recognition is not supported here.' },
}

export interface BrowserSpeechOptions {
  lang?: string
  /** Use on-device recognition when available (default true). Never falls back silently: the badge shows cloud. */
  preferOnDevice?: boolean
}

export class BrowserSpeechProvider implements SttProvider {
  readonly id = 'browser' as const
  readonly name = 'Browser speech'
  isLocal = false

  private readonly lang: string
  private readonly preferOnDevice: boolean
  private rec: Recognition | null = null
  private active = false
  private restartTimer: number | undefined
  private lastStartAt = 0
  private quickRestarts = 0
  private handlers: SttHandlers = {}
  private ended = true
  /** Bumped by stop()/start(): an older start() still awaiting the on-device probe must not begin listening. */
  private session = 0

  constructor(opts: BrowserSpeechOptions = {}) {
    this.lang = opts.lang ?? SPEECH_LANG
    this.preferOnDevice = opts.preferOnDevice ?? true
  }

  async start(onText: (t: SttText) => void, handlers: SttHandlers = {}): Promise<void> {
    const Ctor = getCtor()
    if (!Ctor) {
      throw new SttError('unsupported', 'Web Speech API not available in this browser. Use Chrome or Edge, or scripted replay.')
    }
    this.teardown()
    this.handlers = handlers
    this.ended = false
    const session = ++this.session

    this.isLocal = false
    if (this.preferOnDevice && (await probeOnDevice(this.lang)) === 'available') this.isLocal = true
    if (session !== this.session) {
      // stop() while probing: report the end, never open the mic. (A newer start() owns the handlers now.)
      if (this.handlers === handlers) this.teardown()
      return
    }

    const rec = new Ctor()
    rec.lang = this.lang
    rec.continuous = true
    rec.interimResults = true
    rec.maxAlternatives = 1
    if (this.isLocal) {
      rec.processLocally = true // current spec
      if (typeof Ctor.available !== 'function') rec.mode = 'ondevice-only' // earlier draft
    }

    rec.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        const text = r[0]?.transcript ?? ''
        if (r.isFinal) {
          const t = text.trim()
          if (t) onText({ text: t, final: true })
        } else {
          interim += text
        }
      }
      onText({ text: interim.trim(), final: false })
    }

    rec.onerror = (e) => {
      // 'no-speech' / 'aborted' are routine (silence, our own stop) -> onend restarts if still active.
      const fatal = FATAL[e.error]
      if (!fatal) return
      this.active = false
      this.handlers.onError?.(new SttError(fatal.code, fatal.message))
    }

    rec.onend = () => {
      onText({ text: '', final: false })
      if (this.active && this.rec === rec) {
        // Restart immediately; back off if the engine keeps ending right after starting.
        const quick = Date.now() - this.lastStartAt < 1000
        this.quickRestarts = quick ? this.quickRestarts + 1 : 0
        const delay = this.quickRestarts <= 1 ? 0 : Math.min(2000, (this.quickRestarts - 1) * 250)
        this.restartTimer = window.setTimeout(() => this.safeStart(rec), delay)
        return
      }
      if (this.rec === rec) this.teardown()
    }

    this.rec = rec
    this.active = true
    this.quickRestarts = 0
    this.safeStart(rec)
  }

  /** Graceful stop: the engine flushes its last final result, then `onend` tears down and calls `onEnd`. */
  stop(): void {
    this.session++
    window.clearTimeout(this.restartTimer)
    this.active = false
    const rec = this.rec
    if (!rec) return
    try {
      rec.stop()
    } catch {
      this.teardown()
    }
  }

  private safeStart(rec: Recognition) {
    if (!this.active || this.rec !== rec) return
    this.lastStartAt = Date.now()
    try {
      rec.start()
    } catch {
      // InvalidStateError: already started -> nothing to do.
    }
  }

  /** Detach and abort the current recognition (if any) and report the end once. */
  private teardown() {
    window.clearTimeout(this.restartTimer)
    this.active = false
    const rec = this.rec
    if (rec) {
      this.rec = null
      rec.onresult = null
      rec.onerror = null
      rec.onend = null
      try {
        rec.abort()
      } catch {
        // already stopped
      }
    }
    if (this.ended) return
    this.ended = true
    this.handlers.onEnd?.()
  }
}
