// Scripted replay (P0 demo fallback): streams a synthetic English call word by word at speaking pace.
// Deterministic, offline, no microphone. Each word is an interim hypothesis; the end of a segment is final.

import type { CallScript, SttHandlers, SttProvider, SttText } from './types'

export interface ReplayOptions {
  /** Speaking pace in words per minute (default 160 ≈ calm English speech). */
  wpm?: number
  /** Playback multiplier for rehearsals (1 = real time). */
  speed?: number
  /** Pause between two segments (turn-taking), ms at speed 1. */
  turnPauseMs?: number
}

/** Delay before showing `word`: base pace plus a little extra after punctuation. */
export function wordDelayMs(word: string, wpm: number): number {
  const base = 60_000 / wpm
  if (/[.!?…]$/.test(word)) return base + 320
  if (/[,;:–-]$/.test(word)) return base + 140
  return base
}

/** Total real-time duration of a script in ms (for progress display). */
export function scriptDurationMs(script: CallScript, opts: ReplayOptions = {}): number {
  const wpm = opts.wpm ?? 160
  const pause = opts.turnPauseMs ?? 700
  const speed = opts.speed ?? 1
  let ms = 0
  for (const seg of script.segments) {
    ms += pause
    for (const w of splitWords(seg.text)) ms += wordDelayMs(w, wpm)
  }
  return ms / speed
}

function splitWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

export class ScriptedReplayProvider implements SttProvider {
  readonly id = 'replay' as const
  readonly name = 'Scripted replay'
  readonly isLocal = true
  readonly script: CallScript

  private readonly wpm: number
  private readonly speed: number
  private readonly turnPauseMs: number
  private timer: number | undefined
  private running = false
  private handlers: SttHandlers = {}

  constructor(script: CallScript, opts: ReplayOptions = {}) {
    this.script = script
    this.wpm = opts.wpm ?? 160
    this.speed = Math.max(0.25, opts.speed ?? 1)
    this.turnPauseMs = opts.turnPauseMs ?? 700
  }

  async start(onText: (t: SttText) => void, handlers: SttHandlers = {}): Promise<void> {
    this.stop()
    this.handlers = handlers
    this.running = true

    let segIndex = 0
    let wordIndex = 0
    let words = splitWords(this.script.segments[0]?.text ?? '')

    const schedule = (ms: number, fn: () => void) => {
      this.timer = window.setTimeout(fn, ms / this.speed)
    }

    const step = () => {
      if (!this.running) return
      const seg = this.script.segments[segIndex]
      if (!seg) {
        this.finish()
        return
      }
      wordIndex += 1
      const partial = words.slice(0, wordIndex).join(' ')
      if (wordIndex >= words.length) {
        onText({ text: partial, final: true, speaker: seg.speaker })
        segIndex += 1
        wordIndex = 0
        words = splitWords(this.script.segments[segIndex]?.text ?? '')
        schedule(this.turnPauseMs, step)
      } else {
        onText({ text: partial, final: false, speaker: seg.speaker })
        schedule(wordDelayMs(words[wordIndex], this.wpm), step)
      }
    }

    schedule(this.turnPauseMs, step)
  }

  stop(): void {
    if (!this.running) return
    this.finish()
  }

  private finish() {
    window.clearTimeout(this.timer)
    this.running = false
    this.handlers.onEnd?.()
    this.handlers = {}
  }
}
