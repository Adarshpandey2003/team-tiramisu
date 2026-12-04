// Energy-based voice activity detection + phrase segmenter for the local Whisper provider.
// Input: 16 kHz PCM16 in blocks of any size. Output: one segment per spoken phrase:
//   - speech onset after `onsetMs` of consecutive voiced frames; the segment includes `preRollMs` before it,
//   - ends after `silenceMs` of silence (keeping `trailMs` of it) or at `maxMs` (cut at the quietest frame of
//     the last second, the remainder continues as the next phrase),
//   - phrases with less than `minSpeechMs` of voiced frames are discarded (coughs, clicks, door slams).
// Voiced = frame RMS above an adaptive threshold: max(absolute floor, noise floor × ratio). The noise floor follows
// quieter frames quickly and unvoiced louder frames slowly, and after every phrase it is raised to at least the
// phrase's quietest frame: a steady noise (fan, hum) that opened a "phrase" therefore stops triggering afterwards,
// while real speech (which always has quiet gaps / pre-roll near the background level) leaves the floor alone.
//
// Pure (no DOM), so it runs in tests on synthetic frames. Live-interim hook for a later mode: `inSpeech` +
// `snapshot()` expose the growing phrase buffer so it can be re-transcribed every ~1 s without changing this class.

import { concatInt16, WHISPER_SAMPLE_RATE } from './audio'

export interface VadOptions {
  sampleRate?: number
  frameMs?: number
  preRollMs?: number
  onsetMs?: number
  silenceMs?: number
  trailMs?: number
  maxMs?: number
  minSpeechMs?: number
  /** Absolute minimum RMS (0..1 full scale) for a voiced frame. ~0.008 ≈ -42 dBFS. */
  minRms?: number
  /** Voiced when RMS > noise floor × ratio (start); continuing frames use `ratio × continueFactor`. */
  ratio?: number
  continueFactor?: number
  /** Initial noise floor (RMS). */
  initialFloor?: number
}

export type VadEndReason = 'silence' | 'max' | 'flush'

export interface VadSegment {
  samples: Int16Array
  sampleRate: number
  /** Sample index (since the segmenter started) of the first sample in `samples`. */
  startSample: number
  durationMs: number
  /** Voiced frames × frame length. */
  speechMs: number
  reason: VadEndReason
}

export interface VadEvents {
  /** A phrase started (after the onset frames). */
  onSpeechStart?: () => void
  /** A phrase ended and is long enough to transcribe. */
  onSegment?: (seg: VadSegment) => void
  /** A phrase ended but was too short and was dropped. */
  onDiscard?: (info: { speechMs: number; reason: VadEndReason }) => void
}

interface Frame {
  pcm: Int16Array
  rms: number
  voiced: boolean
}

export const VAD_DEFAULTS: Required<VadOptions> = {
  sampleRate: WHISPER_SAMPLE_RATE,
  frameMs: 20,
  preRollMs: 200,
  onsetMs: 60,
  silenceMs: 600,
  trailMs: 200,
  maxMs: 6000,
  minSpeechMs: 400,
  minRms: 0.008,
  ratio: 3,
  continueFactor: 0.6,
  initialFloor: 0.002,
}

export function frameRms(pcm: Int16Array): number {
  if (!pcm.length) return 0
  let sum = 0
  for (let i = 0; i < pcm.length; i++) {
    const s = pcm[i] / 32768
    sum += s * s
  }
  return Math.sqrt(sum / pcm.length)
}

export class VadSegmenter {
  readonly opts: Required<VadOptions>
  private readonly events: VadEvents
  private readonly frameLen: number
  private readonly preRollFrames: number
  private readonly onsetFrames: number
  private readonly silenceFrames: number
  private readonly trailFrames: number
  private readonly maxFrames: number
  private readonly minSpeechFrames: number

  private pending = new Int16Array(0) // samples not yet forming a full frame
  private samplesSeen = 0 // samples consumed into frames
  private noiseFloor: number

  /** Idle: recent frames (pre-roll + onset run). */
  private ring: Frame[] = []
  private onsetRun = 0
  /** In speech: frames of the open phrase. */
  private seg: Frame[] | null = null
  private segStart = 0
  private silenceRun = 0

  constructor(opts: VadOptions = {}, events: VadEvents = {}) {
    this.opts = { ...VAD_DEFAULTS, ...opts }
    this.events = events
    const o = this.opts
    const frames = (ms: number) => Math.max(0, Math.round(ms / o.frameMs))
    this.frameLen = Math.round((o.sampleRate * o.frameMs) / 1000)
    this.preRollFrames = frames(o.preRollMs)
    this.onsetFrames = Math.max(1, frames(o.onsetMs))
    this.silenceFrames = Math.max(1, frames(o.silenceMs))
    this.trailFrames = frames(o.trailMs)
    this.maxFrames = Math.max(2, frames(o.maxMs))
    this.minSpeechFrames = frames(o.minSpeechMs)
    this.noiseFloor = o.initialFloor
  }

  get inSpeech(): boolean {
    return this.seg !== null
  }

  /** Current adaptive noise floor (RMS, 0..1). */
  get floor(): number {
    return this.noiseFloor
  }

  /** The open phrase so far (empty when idle). Hook for a future "live interim" mode. */
  snapshot(): Int16Array {
    return this.seg ? concatInt16(this.seg.map((f) => f.pcm)) : new Int16Array(0)
  }

  /** Feed 16 kHz PCM16 of any length. */
  push(pcm: Int16Array): void {
    let data = pcm
    if (this.pending.length) {
      data = new Int16Array(this.pending.length + pcm.length)
      data.set(this.pending)
      data.set(pcm, this.pending.length)
    }
    let off = 0
    while (off + this.frameLen <= data.length) {
      this.frame(data.slice(off, off + this.frameLen))
      off += this.frameLen
    }
    this.pending = data.slice(off)
  }

  /** End of input (stop): close the open phrase, if any, as `flush`. */
  flush(): void {
    if (this.seg) this.close('flush')
    this.pending = new Int16Array(0)
    this.ring = []
    this.onsetRun = 0
  }

  private threshold(continuing: boolean): number {
    const o = this.opts
    const t = Math.max(o.minRms, this.noiseFloor * o.ratio)
    return continuing ? t * o.continueFactor : t
  }

  private frame(pcm: Int16Array) {
    const rms = frameRms(pcm)
    const start = this.samplesSeen
    this.samplesSeen += pcm.length

    if (!this.seg) {
      const voiced = rms > this.threshold(false)
      // Adapt the floor only outside speech: fast down, slow up.
      const a = rms < this.noiseFloor ? 0.2 : 0.02
      if (!voiced) this.noiseFloor += a * (rms - this.noiseFloor)
      this.noiseFloor = Math.max(1e-5, this.noiseFloor)

      this.ring.push({ pcm, rms, voiced })
      if (this.ring.length > this.preRollFrames + this.onsetFrames) this.ring.shift()
      this.onsetRun = voiced ? this.onsetRun + 1 : 0
      if (this.onsetRun >= this.onsetFrames) {
        this.seg = this.ring
        this.segStart = start + pcm.length - this.ring.reduce((n, f) => n + f.pcm.length, 0)
        this.ring = []
        this.onsetRun = 0
        this.silenceRun = 0
        this.events.onSpeechStart?.()
      }
      return
    }

    const voiced = rms > this.threshold(true)
    if (rms < this.noiseFloor) this.noiseFloor = Math.max(1e-5, this.noiseFloor + 0.2 * (rms - this.noiseFloor))
    this.seg.push({ pcm, rms, voiced })
    this.silenceRun = voiced ? 0 : this.silenceRun + 1
    if (this.silenceRun >= this.silenceFrames) {
      this.close('silence')
    } else if (this.seg.length >= this.maxFrames) {
      this.splitAtMax()
    }
  }

  /** Max length: cut after the quietest frame of the last second; the rest stays open as the next phrase. */
  private splitAtMax() {
    const seg = this.seg!
    const look = Math.min(seg.length - 1, Math.max(1, Math.round(1000 / this.opts.frameMs)))
    let cut = seg.length - 1
    let best = Infinity
    for (let i = seg.length - look; i < seg.length; i++) {
      if (seg[i].rms < best) {
        best = seg[i].rms
        cut = i
      }
    }
    const head = seg.slice(0, cut + 1)
    const tail = seg.slice(cut + 1)
    const tailStart = this.segStart + head.reduce((n, f) => n + f.pcm.length, 0)
    this.emit(head, this.segStart, 'max')
    this.seg = tail
    this.segStart = tailStart
    // The floor may have risen (steady noise): re-judge the carried-over frames with the new threshold.
    const t = this.threshold(true)
    let run = 0
    for (const f of tail) {
      f.voiced = f.rms > t
      run = f.voiced ? 0 : run + 1
    }
    this.silenceRun = run
    if (run >= this.silenceFrames) this.close('silence')
  }

  private close(reason: VadEndReason) {
    const seg = this.seg!
    this.seg = null
    this.silenceRun = 0
    // Drop trailing silence beyond `trailFrames` (Whisper only needs a short tail; less audio = faster).
    let lastVoiced = -1
    for (let i = seg.length - 1; i >= 0; i--) {
      if (seg[i].voiced) {
        lastVoiced = i
        break
      }
    }
    const end = lastVoiced < 0 ? seg.length : Math.min(seg.length, lastVoiced + 1 + this.trailFrames)
    this.emit(seg.slice(0, end), this.segStart, reason)
  }

  private emit(frames: Frame[], startSample: number, reason: VadEndReason) {
    let quietest = Infinity
    for (const f of frames) quietest = Math.min(quietest, f.rms)
    if (Number.isFinite(quietest)) this.noiseFloor = Math.max(this.noiseFloor, quietest)
    const voiced = frames.reduce((n, f) => n + (f.voiced ? 1 : 0), 0)
    const speechMs = voiced * this.opts.frameMs
    if (voiced < this.minSpeechFrames || frames.length === 0) {
      this.events.onDiscard?.({ speechMs, reason })
      return
    }
    const samples = concatInt16(frames.map((f) => f.pcm))
    this.events.onSegment?.({
      samples,
      sampleRate: this.opts.sampleRate,
      startSample,
      durationMs: (samples.length / this.opts.sampleRate) * 1000,
      speechMs,
      reason,
    })
  }
}
