import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserSpeechProvider, isBrowserSpeechSupported, probeOnDevice, SPEECH_LANG } from './browserSpeech'
import { SttError, type SttText } from './types'

// Plain Node is enough: the provider only needs `window.setTimeout` (faked below) and, for speech, the
// recognition constructor on `window`.
vi.stubGlobal('window', globalThis)

// ---------- fake Web Speech engine ----------

type Result = { isFinal: boolean; length: number; [i: number]: { transcript: string } }

class FakeRecognition {
  static instances: FakeRecognition[] = []
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 0
  processLocally?: boolean
  mode?: string
  onresult: ((e: { resultIndex: number; results: Result[] }) => void) | null = null
  onerror: ((e: { error: string; message?: string }) => void) | null = null
  onend: (() => void) | null = null
  onstart: (() => void) | null = null
  starts = 0
  stops = 0
  aborts = 0
  running = false
  /** When true, stop() ends the session like Chrome does (asynchronously would be closer; sync keeps tests simple). */
  endOnStop = true

  constructor() {
    FakeRecognition.instances.push(this)
  }
  start() {
    if (this.running) throw new Error('InvalidStateError')
    this.running = true
    this.starts++
  }
  stop() {
    this.stops++
    if (this.endOnStop) this.end()
  }
  abort() {
    this.aborts++
    this.running = false
  }

  // test helpers (what the browser would do)
  end() {
    this.running = false
    this.onend?.()
  }
  emit(resultIndex: number, results: [string, boolean][]) {
    const list: Result[] = results.map(([transcript, isFinal]) => ({ isFinal, length: 1, 0: { transcript } }))
    this.onresult?.({ resultIndex, results: list })
  }
  fail(error: string) {
    this.onerror?.({ error })
  }
}

type Ctor = typeof FakeRecognition & {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>
  availableOnDevice?: (lang: string) => Promise<string>
}

function install(extra: Partial<Pick<Ctor, 'available' | 'availableOnDevice'>> = {}): Ctor {
  const ctor = class extends FakeRecognition {} as Ctor
  Object.assign(ctor, extra)
  ;(window as unknown as { webkitSpeechRecognition?: Ctor }).webkitSpeechRecognition = ctor
  return ctor
}

const last = () => {
  const r = FakeRecognition.instances.at(-1)
  if (!r) throw new Error('no recognition created')
  return r
}

beforeEach(() => {
  FakeRecognition.instances = []
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  const w = window as unknown as Record<string, unknown>
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
})

const collect = () => {
  const out: SttText[] = []
  return { out, onText: (t: SttText) => out.push(t) }
}

// ---------- tests ----------

describe('support detection', () => {
  it('is unsupported without a SpeechRecognition constructor', async () => {
    expect(isBrowserSpeechSupported()).toBe(false)
    expect(await probeOnDevice()).toBe('unsupported')
    const p = new BrowserSpeechProvider()
    await expect(p.start(() => {})).rejects.toMatchObject({ name: 'SttError', code: 'unsupported' })
  })

  it('detects the prefixed and unprefixed constructor', () => {
    install()
    expect(isBrowserSpeechSupported()).toBe(true)
    const w = window as unknown as Record<string, unknown>
    w.SpeechRecognition = w.webkitSpeechRecognition
    delete w.webkitSpeechRecognition
    expect(isBrowserSpeechSupported()).toBe(true)
  })
})

describe('BrowserSpeechProvider', () => {
  it('configures English continuous recognition with interim results (cloud when on-device is unknown)', async () => {
    install()
    const p = new BrowserSpeechProvider()
    await p.start(() => {})
    const rec = last()
    expect(rec.lang).toBe(SPEECH_LANG)
    expect(rec.lang).toBe('en-US')
    expect(rec.continuous).toBe(true)
    expect(rec.interimResults).toBe(true)
    expect(rec.starts).toBe(1)
    expect(rec.processLocally).toBeUndefined()
    expect(p.isLocal).toBe(false)
    p.stop()
  })

  it('turns interim hypotheses into a final segment', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const { out, onText } = collect()
    await p.start(onText)
    const rec = last()

    rec.emit(0, [['My husband', false]])
    expect(out.at(-1)).toEqual({ text: 'My husband', final: false })

    rec.emit(0, [['My husband is', false]])
    expect(out.at(-1)).toEqual({ text: 'My husband is', final: false })

    // Final first result plus a new interim one in the same event.
    rec.emit(0, [
      [' My husband is slurring ', true],
      [' for', false],
    ])
    expect(out.slice(-2)).toEqual([
      { text: 'My husband is slurring', final: true },
      { text: 'for', final: false },
    ])

    // resultIndex skips results that were already final.
    rec.emit(1, [
      ['My husband is slurring', true],
      ['for ten minutes', true],
    ])
    expect(out.slice(-2)).toEqual([
      { text: 'for ten minutes', final: true },
      { text: '', final: false },
    ])
    expect(out.filter((t) => t.final).map((t) => t.text)).toEqual(['My husband is slurring', 'for ten minutes'])
    p.stop()
  })

  it('auto-restarts in onend while active (Chrome stops after silence)', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const { out, onText } = collect()
    const onEnd = vi.fn()
    await p.start(onText, { onEnd })
    const rec = last()

    vi.advanceTimersByTime(5_000)
    rec.end()
    expect(out.at(-1)).toEqual({ text: '', final: false }) // stale interim cleared
    expect(rec.starts).toBe(1)
    vi.advanceTimersByTime(0)
    expect(rec.starts).toBe(2)
    expect(FakeRecognition.instances).toHaveLength(1) // same engine object is reused
    expect(onEnd).not.toHaveBeenCalled()

    // Recognition keeps working after the restart.
    rec.emit(0, [['Hallo', true]])
    expect(out.at(-2)).toEqual({ text: 'Hallo', final: true })
    p.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('backs off when the engine keeps ending right after starting', async () => {
    install()
    const p = new BrowserSpeechProvider()
    await p.start(() => {})
    const rec = last()

    rec.end() // quick #1 -> immediate
    vi.advanceTimersByTime(0)
    expect(rec.starts).toBe(2)

    rec.end() // quick #2 -> 250 ms
    vi.advanceTimersByTime(249)
    expect(rec.starts).toBe(2)
    vi.advanceTimersByTime(1)
    expect(rec.starts).toBe(3)

    rec.end() // quick #3 -> 500 ms
    vi.advanceTimersByTime(499)
    expect(rec.starts).toBe(3)
    vi.advanceTimersByTime(1)
    expect(rec.starts).toBe(4)

    // A long session resets the back-off.
    vi.advanceTimersByTime(2_000)
    rec.end()
    vi.advanceTimersByTime(0)
    expect(rec.starts).toBe(5)
    p.stop()
  })

  it('stop() ends gracefully: no restart, onEnd once, engine detached', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const onEnd = vi.fn()
    const { out, onText } = collect()
    await p.start(onText, { onEnd })
    const rec = last()

    p.stop()
    expect(rec.stops).toBe(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(rec.onresult).toBeNull()
    vi.runAllTimers()
    expect(rec.starts).toBe(1)

    p.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(out).toEqual([{ text: '', final: false }])
  })

  it('stop() before the engine reports onend still ends exactly once', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const onEnd = vi.fn()
    await p.start(() => {}, { onEnd })
    const rec = last()
    rec.endOnStop = false

    p.stop()
    expect(onEnd).not.toHaveBeenCalled() // waiting for the engine to flush its last result
    rec.end()
    expect(onEnd).toHaveBeenCalledTimes(1)
    vi.runAllTimers()
    expect(rec.starts).toBe(1)
  })

  it('reports fatal errors and does not restart', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const onError = vi.fn()
    const onEnd = vi.fn()
    await p.start(() => {}, { onError, onEnd })
    const rec = last()

    rec.fail('not-allowed')
    expect(onError).toHaveBeenCalledTimes(1)
    const err = onError.mock.calls[0][0] as SttError
    expect(err).toBeInstanceOf(SttError)
    expect(err.code).toBe('not-allowed')

    rec.end()
    vi.runAllTimers()
    expect(rec.starts).toBe(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('treats no-speech / aborted as routine and keeps listening', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const onError = vi.fn()
    await p.start(() => {}, { onError })
    const rec = last()

    rec.fail('no-speech')
    rec.end()
    vi.runAllTimers()
    expect(onError).not.toHaveBeenCalled()
    expect(rec.starts).toBe(2)
    p.stop()
  })

  it('uses on-device recognition when available (current spec)', async () => {
    const available = vi.fn(async (_opts: { langs: string[]; processLocally: boolean }) => 'available')
    install({ available })
    const p = new BrowserSpeechProvider()
    await p.start(() => {})
    expect(available).toHaveBeenCalledWith({ langs: ['en-US'], processLocally: true })
    expect(p.isLocal).toBe(true)
    expect(last().processLocally).toBe(true)
    expect(last().mode).toBeUndefined()
    p.stop()
  })

  it('uses on-device recognition via the earlier draft API', async () => {
    install({ availableOnDevice: async () => 'available' })
    const p = new BrowserSpeechProvider()
    await p.start(() => {})
    expect(p.isLocal).toBe(true)
    expect(last().mode).toBe('ondevice-only')
    p.stop()
  })

  it('stays cloud when on-device is only downloadable or preferOnDevice is off', async () => {
    install({ available: async () => 'downloadable' })
    const a = new BrowserSpeechProvider()
    await a.start(() => {})
    expect(a.isLocal).toBe(false)
    a.stop()

    const available = vi.fn(async (_opts: { langs: string[]; processLocally: boolean }) => 'available')
    install({ available })
    const b = new BrowserSpeechProvider({ preferOnDevice: false })
    await b.start(() => {})
    expect(available).not.toHaveBeenCalled()
    expect(b.isLocal).toBe(false)
    b.stop()
  })

  it('stop() during the on-device probe never opens the mic', async () => {
    let resolve!: (v: string) => void
    install({ available: () => new Promise<string>((r) => (resolve = r)) })
    const p = new BrowserSpeechProvider()
    const onEnd = vi.fn()
    const started = p.start(() => {}, { onEnd })

    p.stop()
    resolve('available')
    await started
    expect(FakeRecognition.instances).toHaveLength(0)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('a second start() replaces the first session', async () => {
    install()
    const p = new BrowserSpeechProvider()
    const firstEnd = vi.fn()
    const first = collect()
    await p.start(first.onText, { onEnd: firstEnd })
    const rec1 = last()

    const second = collect()
    await p.start(second.onText)
    const rec2 = last()
    expect(rec2).not.toBe(rec1)
    expect(rec1.aborts).toBe(1)
    expect(firstEnd).toHaveBeenCalledTimes(1)

    rec2.emit(0, [['zwei', true]])
    expect(second.out[0]).toEqual({ text: 'zwei', final: true })
    expect(first.out).toEqual([])
    p.stop()
  })
})
