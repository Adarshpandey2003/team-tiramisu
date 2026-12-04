import { describe, expect, it } from 'vitest'
import { concatInt16, Downsampler, encodeWav, floatToInt16, wavBlob } from './audio'

const ascii = (v: DataView, off: number, n: number) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(off + i)))

describe('encodeWav', () => {
  it('writes a 44-byte PCM16 mono header followed by little-endian samples', () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768])
    const buf = encodeWav(samples, 16000)
    const v = new DataView(buf)
    expect(buf.byteLength).toBe(44 + samples.length * 2)
    expect(ascii(v, 0, 4)).toBe('RIFF')
    expect(v.getUint32(4, true)).toBe(36 + samples.length * 2)
    expect(ascii(v, 8, 4)).toBe('WAVE')
    expect(ascii(v, 12, 4)).toBe('fmt ')
    expect(v.getUint32(16, true)).toBe(16)
    expect(v.getUint16(20, true)).toBe(1) // PCM
    expect(v.getUint16(22, true)).toBe(1) // mono
    expect(v.getUint32(24, true)).toBe(16000)
    expect(v.getUint32(28, true)).toBe(32000)
    expect(v.getUint16(32, true)).toBe(2)
    expect(v.getUint16(34, true)).toBe(16)
    expect(ascii(v, 36, 4)).toBe('data')
    expect(v.getUint32(40, true)).toBe(samples.length * 2)
    expect(Array.from({ length: samples.length }, (_, i) => v.getInt16(44 + i * 2, true))).toEqual(Array.from(samples))
  })

  it('handles an empty chunk and wraps it in an audio/wav Blob', () => {
    expect(encodeWav(new Int16Array(0)).byteLength).toBe(44)
    const blob = wavBlob(new Int16Array(160))
    expect(blob.type).toBe('audio/wav')
    expect(blob.size).toBe(44 + 320)
  })
})

describe('floatToInt16', () => {
  it('scales and clamps', () => {
    expect(Array.from(floatToInt16(Float32Array.from([0, 1, -1, 2, -2, 0.5])))).toEqual([0, 32767, -32768, 32767, -32768, 16384])
  })
})

describe('concatInt16', () => {
  it('joins blocks in order', () => {
    expect(Array.from(concatInt16([Int16Array.from([1, 2]), new Int16Array(0), Int16Array.from([3])]))).toEqual([1, 2, 3])
  })
})

describe('Downsampler', () => {
  it('48 kHz -> 16 kHz averages each group of 3 samples', () => {
    const d = new Downsampler(48000, 16000)
    const out = d.process(Float32Array.from([0, 0.3, 0.6, 1, 1, 1, -0.3, -0.3, -0.3]))
    expect(out.length).toBe(3)
    expect(out[0]).toBeCloseTo(0.3)
    expect(out[1]).toBeCloseTo(1)
    expect(out[2]).toBeCloseTo(-0.3)
  })

  it('gives the same output for odd block sizes as for one block (state carried across calls)', () => {
    const input = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000))
    const whole = new Downsampler(48000).process(input)
    const d = new Downsampler(48000)
    const parts: number[] = []
    for (let off = 0; off < input.length; off += 127) parts.push(...d.process(input.subarray(off, off + 127)))
    expect(whole.length).toBe(1600)
    expect(parts.length).toBe(1600)
    for (let i = 0; i < whole.length; i++) expect(parts[i]).toBeCloseTo(whole[i], 6)
  })

  it('keeps a 440 Hz tone and its amplitude at 16 kHz', () => {
    const input = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000))
    const out = new Downsampler(48000).process(input)
    expect(out.length).toBe(16000)
    const peak = out.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
    expect(peak).toBeGreaterThan(0.48)
    expect(peak).toBeLessThanOrEqual(0.5)
  })

  it('handles non-integer ratios (44.1 kHz) with the right output length', () => {
    const d = new Downsampler(44100)
    let n = 0
    for (let i = 0; i < 10; i++) n += d.process(new Float32Array(4410)).length
    expect(Math.abs(n - 16000)).toBeLessThanOrEqual(1)
  })

  it('passes 16 kHz through unchanged', () => {
    const x = Float32Array.from([0.1, 0.2, 0.3])
    expect(Array.from(new Downsampler(16000).process(x))).toEqual(Array.from(x))
  })
})
