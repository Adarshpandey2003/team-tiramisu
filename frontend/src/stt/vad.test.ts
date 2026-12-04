import { describe, expect, it } from 'vitest'
import { VadSegmenter, type VadSegment } from './vad'

const SR = 16000
const n = (ms: number) => Math.round((SR * ms) / 1000)

/** Synthetic "speech": 220 Hz tone (RMS ≈ amp/√2). */
function tone(ms: number, amp = 0.2): Int16Array {
  return Int16Array.from({ length: n(ms) }, (_, i) => Math.round(amp * 32767 * Math.sin((2 * Math.PI * 220 * i) / SR)))
}

/** Background: tiny alternating noise (RMS ≈ 0.001). */
function quiet(ms: number, amp = 0.001): Int16Array {
  return Int16Array.from({ length: n(ms) }, (_, i) => (i % 2 ? 1 : -1) * Math.round(amp * 32767))
}

function setup(opts = {}) {
  const segments: VadSegment[] = []
  const discards: number[] = []
  let starts = 0
  const vad = new VadSegmenter(opts, {
    onSpeechStart: () => starts++,
    onSegment: (s) => segments.push(s),
    onDiscard: (d) => discards.push(d.speechMs),
  })
  return { vad, segments, discards, starts: () => starts }
}

/** Push in odd-sized blocks, like the worklet does. */
function feed(vad: VadSegmenter, pcm: Int16Array, block = 683) {
  for (let off = 0; off < pcm.length; off += block) vad.push(pcm.subarray(off, off + block))
}

describe('VadSegmenter', () => {
  it('detects onset, keeps 200 ms pre-roll and ends after 600 ms of silence (keeping 200 ms trail)', () => {
    const { vad, segments, starts } = setup()
    feed(vad, quiet(1000))
    expect(vad.inSpeech).toBe(false)
    feed(vad, tone(1000))
    expect(vad.inSpeech).toBe(true)
    expect(starts()).toBe(1)

    feed(vad, quiet(580))
    expect(segments).toHaveLength(0) // not yet: 580 ms < 600 ms
    feed(vad, quiet(20))
    expect(segments).toHaveLength(1)
    expect(vad.inSpeech).toBe(false)

    const s = segments[0]
    expect(s.reason).toBe('silence')
    expect(s.sampleRate).toBe(SR)
    expect(s.startSample).toBe(n(800)) // 200 ms before the speech started at 1000 ms
    expect(s.durationMs).toBe(200 + 1000 + 200) // pre-roll + speech + kept trail
    expect(s.speechMs).toBe(1000)
    // the pre-roll is the quiet background, the speech starts exactly 200 ms in
    expect(Math.abs(s.samples[n(100)])).toBeLessThan(100)
    expect(Array.from(s.samples.subarray(n(200), n(200) + 50))).toEqual(Array.from(tone(1000).subarray(0, 50)))
  })

  it('splits long speech at max length, cutting at the quietest frame of the last second', () => {
    const { vad, segments } = setup()
    feed(vad, quiet(500))
    feed(vad, tone(5500))
    feed(vad, quiet(40)) // short dip (< 600 ms): not an end, but the natural cut point
    feed(vad, tone(3000))
    feed(vad, quiet(1000))

    expect(segments.length).toBe(2)
    const [a, b] = segments
    expect(a.reason).toBe('max')
    expect(a.durationMs).toBeLessThanOrEqual(6000)
    expect(a.startSample).toBe(n(300))
    // pre-roll 200 + 5500 speech + the first dip frame -> 5720 ms
    expect(a.durationMs).toBe(5720)
    expect(b.reason).toBe('silence')
    expect(b.startSample).toBe(a.startSample + a.samples.length) // contiguous: no audio lost
    expect(b.speechMs).toBe(3000)
  })

  it('never exceeds max length when the speaker never pauses for 600 ms', () => {
    const { vad, segments } = setup({ maxMs: 2000 })
    feed(vad, quiet(300))
    for (let i = 0; i < 10; i++) {
      feed(vad, tone(660))
      feed(vad, quiet(40)) // gaps between words
    }
    feed(vad, quiet(800))
    expect(segments.length).toBeGreaterThanOrEqual(4)
    for (const s of segments) expect(s.durationMs).toBeLessThanOrEqual(2000)
    for (let i = 1; i < segments.length; i++) {
      expect(segments[i].startSample).toBe(segments[i - 1].startSample + segments[i - 1].samples.length)
    }
  })

  it('drops phrases with less than 400 ms of speech', () => {
    const { vad, segments, discards, starts } = setup()
    feed(vad, quiet(500))
    feed(vad, tone(300)) // cough
    feed(vad, quiet(800))
    expect(starts()).toBe(1)
    expect(segments).toHaveLength(0)
    expect(discards).toEqual([300])

    feed(vad, tone(500))
    feed(vad, quiet(800))
    expect(segments).toHaveLength(1)
    expect(segments[0].speechMs).toBe(500)
  })

  it('ignores clicks shorter than the onset time', () => {
    const { vad, starts } = setup()
    feed(vad, quiet(300))
    feed(vad, tone(40))
    feed(vad, quiet(300))
    expect(starts()).toBe(0)
  })

  it('stays silent below the absolute threshold, however quiet the room', () => {
    const { vad, starts } = setup()
    feed(vad, quiet(2000, 0.0001))
    feed(vad, tone(1000, 0.005)) // RMS ≈ 0.0035 < minRms 0.008
    expect(starts()).toBe(0)
  })

  it('adapts to steady background noise: one phrase at most, then the noise no longer triggers', () => {
    const { vad, segments, starts } = setup()
    feed(vad, quiet(10_000, 0.03)) // RMS ≈ 0.03, louder than minRms
    const before = starts()
    expect(before).toBeLessThanOrEqual(2)
    expect(vad.floor).toBeGreaterThan(0.02)
    feed(vad, quiet(10_000, 0.03))
    expect(starts()).toBe(before)
    // speech clearly above the noise still triggers
    feed(vad, tone(1000, 0.4))
    feed(vad, quiet(1000, 0.03))
    expect(starts()).toBe(before + 1)
    expect(segments.length).toBeLessThanOrEqual(2) // at most one noise phrase was let through
    expect(segments.at(-1)?.speechMs).toBe(1000)
  })

  it('flush() closes the open phrase (stop while speaking)', () => {
    const { vad, segments } = setup()
    feed(vad, quiet(300))
    feed(vad, tone(800))
    vad.flush()
    expect(segments).toHaveLength(1)
    expect(segments[0].reason).toBe('flush')
    expect(vad.inSpeech).toBe(false)
  })

  it('snapshot() exposes the growing phrase (hook for a live interim mode)', () => {
    const { vad } = setup()
    feed(vad, quiet(300))
    expect(vad.snapshot().length).toBe(0)
    feed(vad, tone(500))
    expect(vad.snapshot().length).toBe(n(200 + 500))
  })
})
