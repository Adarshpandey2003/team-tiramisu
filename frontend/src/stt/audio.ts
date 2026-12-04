// Pure audio helpers for the local Whisper provider: streaming downsampler, float -> PCM16, WAV encoder.
// No DOM APIs here, so everything is unit-testable in plain Node.

/** Sample rate Whisper expects (and what we upload). */
export const WHISPER_SAMPLE_RATE = 16_000

/** Float [-1, 1] -> signed 16-bit PCM (clamped). */
export function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]))
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff)
  }
  return out
}

/**
 * Streaming downsampler (e.g. 48 kHz / 44.1 kHz mic -> 16 kHz). Each output sample is the mean of the input
 * samples in its window (box low-pass + decimation): cheap, good enough for speech, and it keeps the fractional
 * position between calls so arbitrary block sizes give exactly the same output as one big block.
 */
export class Downsampler {
  readonly inRate: number
  readonly outRate: number
  private readonly ratio: number
  private rest: Float32Array = new Float32Array(0)
  private pos = 0

  constructor(inRate: number, outRate = WHISPER_SAMPLE_RATE) {
    if (!(inRate > 0) || !(outRate > 0)) throw new Error('sample rates must be positive')
    this.inRate = inRate
    this.outRate = outRate
    this.ratio = inRate / outRate
  }

  process(input: Float32Array): Float32Array {
    if (this.ratio === 1) return input.slice()
    let data = input
    if (this.rest.length) {
      data = new Float32Array(this.rest.length + input.length)
      data.set(this.rest)
      data.set(input, this.rest.length)
    }
    const ratio = this.ratio
    const out = new Float32Array(Math.max(0, Math.floor((data.length - this.pos) / ratio)))
    let n = 0
    let p = this.pos
    while (p + ratio <= data.length && n < out.length) {
      const start = Math.floor(p)
      const end = Math.max(start + 1, Math.floor(p + ratio))
      let sum = 0
      for (let k = start; k < end; k++) sum += data[k]
      out[n++] = sum / (end - start)
      p += ratio
    }
    const keep = Math.floor(p)
    this.rest = data.slice(keep)
    this.pos = p - keep
    return n === out.length ? out : out.slice(0, n)
  }

  reset(): void {
    this.rest = new Float32Array(0)
    this.pos = 0
  }
}

/** Concatenate PCM16 blocks. */
export function concatInt16(parts: readonly Int16Array[]): Int16Array {
  let len = 0
  for (const p of parts) len += p.length
  const out = new Int16Array(len)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

/** RIFF/WAVE, PCM 16-bit little-endian, mono. Returns the raw bytes (44-byte header + samples). */
export function encodeWav(samples: Int16Array, sampleRate = WHISPER_SAMPLE_RATE): ArrayBuffer {
  const dataBytes = samples.length * 2
  const buf = new ArrayBuffer(44 + dataBytes)
  const v = new DataView(buf)
  const ascii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  v.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  v.setUint32(16, 16, true) // fmt chunk size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true) // byte rate
  v.setUint16(32, 2, true) // block align
  v.setUint16(34, 16, true) // bits per sample
  ascii(36, 'data')
  v.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, samples[i], true)
  return buf
}

/** WAV as a Blob ready for multipart upload. */
export function wavBlob(samples: Int16Array, sampleRate = WHISPER_SAMPLE_RATE): Blob {
  return new Blob([encodeWav(samples, sampleRate)], { type: 'audio/wav' })
}
