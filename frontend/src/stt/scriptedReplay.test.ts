import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScriptedReplayProvider, scriptDurationMs, wordDelayMs } from './scriptedReplay'
import type { CallScript, SttText } from './types'

// Plain Node is enough: the provider only needs `window.setTimeout` (faked below) and, for speech, the
// recognition constructor on `window`.
vi.stubGlobal('window', globalThis)

// wpm 60 -> 1000 ms per word; +140 ms after , ; : and +320 ms after . ! ?
const WPM = 60
const PAUSE = 700

const script: CallScript = {
  id: 'test',
  title: 'Test call',
  location: { lat: 52.85, lng: 11.15, text: 'Salzwedel' },
  segments: [
    { speaker: 'dispatcher', text: 'Emergency, where exactly?' },
    { speaker: 'caller', text: 'Salzwedel.  Help' },
  ],
}

describe('wordDelayMs', () => {
  it('adds a pause after punctuation', () => {
    expect(wordDelayMs('where', WPM)).toBe(1000)
    expect(wordDelayMs('Emergency,', WPM)).toBe(1140)
    expect(wordDelayMs('exactly?', WPM)).toBe(1320)
    expect(wordDelayMs('Help!', WPM)).toBe(1320)
    expect(wordDelayMs('so…', WPM)).toBe(1320)
    expect(wordDelayMs('where', 160)).toBe(375)
  })
})

describe('scriptDurationMs', () => {
  it('sums turn pauses and word delays, scaled by speed', () => {
    const expected = PAUSE + 1140 + 1000 + 1320 + PAUSE + 1320 + 1000
    expect(scriptDurationMs(script, { wpm: WPM })).toBe(expected)
    expect(scriptDurationMs(script, { wpm: WPM, speed: 2 })).toBe(expected / 2)
  })
})

describe('ScriptedReplayProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const collect = () => {
    const out: SttText[] = []
    return { out, onText: (t: SttText) => out.push(t) }
  }

  it('is a local provider', () => {
    const p = new ScriptedReplayProvider(script)
    expect(p.id).toBe('replay')
    expect(p.isLocal).toBe(true)
  })

  it('streams words as interim text, ends each segment with a final, then ends', async () => {
    const p = new ScriptedReplayProvider(script, { wpm: WPM })
    const { out, onText } = collect()
    const onEnd = vi.fn()
    await p.start(onText, { onEnd })

    vi.advanceTimersByTime(PAUSE - 1)
    expect(out).toEqual([])
    vi.advanceTimersByTime(1)
    expect(out).toEqual([{ text: 'Emergency,', final: false, speaker: 'dispatcher' }])

    // The delay before a word depends on that word's own punctuation.
    vi.advanceTimersByTime(wordDelayMs('where', WPM))
    expect(out.at(-1)).toEqual({ text: 'Emergency, where', final: false, speaker: 'dispatcher' })
    vi.advanceTimersByTime(wordDelayMs('exactly?', WPM))
    expect(out.at(-1)).toEqual({ text: 'Emergency, where exactly?', final: true, speaker: 'dispatcher' })

    vi.advanceTimersByTime(PAUSE)
    expect(out.at(-1)).toEqual({ text: 'Salzwedel.', final: false, speaker: 'caller' })
    vi.advanceTimersByTime(wordDelayMs('Help', WPM))
    // Double spaces in the script collapse.
    expect(out.at(-1)).toEqual({ text: 'Salzwedel. Help', final: true, speaker: 'caller' })
    expect(onEnd).not.toHaveBeenCalled()

    vi.advanceTimersByTime(PAUSE)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(out.filter((t) => t.final).map((t) => t.text)).toEqual(['Emergency, where exactly?', 'Salzwedel. Help'])

    vi.runAllTimers()
    expect(out).toHaveLength(5)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('emits a one-word segment directly as final', async () => {
    const p = new ScriptedReplayProvider({ ...script, segments: [{ speaker: 'caller', text: 'Hello?' }] }, { wpm: WPM })
    const { out, onText } = collect()
    await p.start(onText)
    vi.advanceTimersByTime(PAUSE)
    expect(out).toEqual([{ text: 'Hello?', final: true, speaker: 'caller' }])
  })

  it('ends immediately after the first pause for an empty script', async () => {
    const p = new ScriptedReplayProvider({ ...script, segments: [] }, { wpm: WPM })
    const { out, onText } = collect()
    const onEnd = vi.fn()
    await p.start(onText, { onEnd })
    vi.advanceTimersByTime(PAUSE)
    expect(out).toEqual([])
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('plays faster with speed > 1 (clamped at 0.25 for slow motion)', async () => {
    const fast = new ScriptedReplayProvider(script, { wpm: WPM, speed: 2, turnPauseMs: 1000 })
    const a = collect()
    await fast.start(a.onText)
    vi.advanceTimersByTime(499)
    expect(a.out).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(a.out).toHaveLength(1)
    fast.stop()

    const slow = new ScriptedReplayProvider(script, { wpm: WPM, speed: 0.01, turnPauseMs: 1000 })
    const b = collect()
    await slow.start(b.onText)
    vi.advanceTimersByTime(4000) // 1000 / 0.25
    expect(b.out).toHaveLength(1)
    slow.stop()
  })

  it('stop() ends once and emits nothing afterwards', async () => {
    const p = new ScriptedReplayProvider(script, { wpm: WPM })
    const { out, onText } = collect()
    const onEnd = vi.fn()
    await p.start(onText, { onEnd })
    vi.advanceTimersByTime(PAUSE)
    expect(out).toHaveLength(1)

    p.stop()
    p.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
    vi.runAllTimers()
    expect(out).toHaveLength(1)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('start() while running ends the previous run and restarts from the top', async () => {
    const p = new ScriptedReplayProvider(script, { wpm: WPM })
    const first = collect()
    const firstEnd = vi.fn()
    await p.start(first.onText, { onEnd: firstEnd })
    vi.advanceTimersByTime(PAUSE + 1000)
    expect(first.out).toHaveLength(2)

    const second = collect()
    await p.start(second.onText)
    expect(firstEnd).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(PAUSE)
    expect(second.out).toEqual([{ text: 'Emergency,', final: false, speaker: 'dispatcher' }])
    expect(first.out).toHaveLength(2)
    p.stop()
  })
})
