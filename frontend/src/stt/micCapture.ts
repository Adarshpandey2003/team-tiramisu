// Microphone capture for the local Whisper provider: getUserMedia (mono, echo cancellation + noise suppression)
// -> AudioContext -> AudioWorklet (inline module from a Blob URL; ScriptProcessorNode fallback) -> raw Float32
// blocks at the context's sample rate. Downsampling / VAD happen on the main thread (cheap at 16 kHz).
// Audio never leaves this module except as blocks handed to `onAudio`.

import { SttError } from './types'

export interface MicCapture {
  readonly sampleRate: number
  /** 'worklet' or 'script-processor' (fallback). */
  readonly mode: 'worklet' | 'script-processor'
  close(): void
}

export interface MicCaptureOptions {
  onAudio: (block: Float32Array) => void
  /** The mic stopped by itself (unplugged, permission revoked). */
  onEnded?: () => void
}

const WORKLET_NAME = 'tib-whisper-capture'

// Posts ~2048-sample blocks (≈ 43 ms at 48 kHz) to the main thread. Kept as a string so no extra build asset is needed.
const WORKLET_SOURCE = `
class TibWhisperCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(2048)
    this.n = 0
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i]
        if (this.n === this.buf.length) {
          this.port.postMessage(this.buf.slice(0))
          this.n = 0
        }
      }
    }
    return true
  }
}
registerProcessor('${WORKLET_NAME}', TibWhisperCapture)
`

/** DOMException from getUserMedia -> SttError with a message for the call taker. */
export function micError(e: unknown): SttError {
  const name = (e as { name?: string } | null)?.name ?? ''
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return new SttError('not-allowed', 'Microphone access was denied. Allow the mic for this site or use scripted replay.')
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return new SttError('audio-capture', 'No microphone found. Connect a headset or use scripted replay.')
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return new SttError('audio-capture', 'The microphone is busy or failed to start (in use by another application?).')
    default:
      return new SttError('audio-capture', `Microphone could not be opened${name ? ` (${name})` : ''}.`)
  }
}

export function isMicCaptureSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof window !== 'undefined' &&
    typeof window.AudioContext === 'function'
  )
}

export async function openMicCapture({ onAudio, onEnded }: MicCaptureOptions): Promise<MicCapture> {
  if (!isMicCaptureSupported()) {
    throw new SttError('unsupported', 'Microphone capture needs a modern browser on localhost or https.')
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
  } catch (e) {
    throw micError(e)
  }

  const ctx = new AudioContext()
  const cleanup: (() => void)[] = []
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    for (const fn of cleanup.reverse()) {
      try {
        fn()
      } catch {
        // already gone
      }
    }
  }
  cleanup.push(() => {
    for (const t of stream.getTracks()) {
      t.onended = null
      t.stop()
    }
  })
  cleanup.push(() => void ctx.close())

  try {
    if (ctx.state === 'suspended') await ctx.resume()
    const source = ctx.createMediaStreamSource(stream)
    // Zero-gain sink: keeps the graph pulling audio without playing the mic back.
    const sink = ctx.createGain()
    sink.gain.value = 0
    sink.connect(ctx.destination)
    cleanup.push(() => {
      source.disconnect()
      sink.disconnect()
    })

    let mode: MicCapture['mode'] = 'worklet'
    try {
      if (!ctx.audioWorklet) throw new Error('no AudioWorklet')
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
      try {
        await ctx.audioWorklet.addModule(url)
      } finally {
        URL.revokeObjectURL(url)
      }
      const node = new AudioWorkletNode(ctx, WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      })
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (!closed) onAudio(ev.data)
      }
      source.connect(node)
      node.connect(sink)
      cleanup.push(() => {
        node.port.onmessage = null
        node.disconnect()
      })
    } catch {
      // CSP blocking blob: modules, very old browsers, …: the deprecated ScriptProcessorNode still works everywhere.
      mode = 'script-processor'
      const proc = ctx.createScriptProcessor(4096, 1, 1)
      proc.onaudioprocess = (ev) => {
        if (!closed) onAudio(ev.inputBuffer.getChannelData(0).slice())
      }
      source.connect(proc)
      proc.connect(sink)
      cleanup.push(() => {
        proc.onaudioprocess = null
        proc.disconnect()
      })
    }

    for (const t of stream.getAudioTracks()) {
      t.onended = () => {
        if (closed) return
        close()
        onEnded?.()
      }
    }

    return { sampleRate: ctx.sampleRate, mode, close }
  } catch (e) {
    close()
    throw e instanceof SttError ? e : new SttError('audio-capture', 'Audio processing could not start in this browser.')
  }
}
