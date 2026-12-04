import { Chip } from '../Chip'
import type { CallInputMode } from '../../stt'
import { SPEECH_LANG } from '../../stt'
import { shortModelName, useWhisperHealth, useWhisperStats } from './useWhisperHealth'

export interface SttBadgeProps {
  mode: CallInputMode
  /** From the speech provider after start; null = not started yet (unknown). */
  isLocal: boolean | null
  listening?: boolean
  className?: string
}

/** Local Whisper: green once the model is loaded (model · local · device · last phrase latency). */
function WhisperBadge({ listening, className }: { listening?: boolean; className?: string }) {
  const { state, health } = useWhisperHealth(true)
  const live = useWhisperStats()
  const model = shortModelName(live.model ?? health?.model)
  const device = live.device ?? health?.device
  if (state === 'ready' || (listening && live.device)) {
    const latency = live.lastLatencyMs != null ? ` · ${live.lastLatencyMs} ms` : ''
    return (
      <Chip
        tone="secure"
        dot
        className={className}
        title={`Local faster-whisper on this machine${health?.compute_type ? ` (${health.compute_type})` : ''}: audio never leaves the dispatch center.${health?.error ? ` ${health.error}` : ''}${live.lastLatencyMs != null ? ' Latency = server time for the last phrase.' : ''}`}
      >
        {listening ? '● ' : ''}Whisper {model} · local{device ? ` · ${device}` : ''}
        {latency}
      </Chip>
    )
  }
  const label: Record<Exclude<typeof state, 'ready'>, string> = {
    checking: 'checking…',
    loading: 'loading model…',
    unavailable: 'unavailable',
    offline: 'backend offline',
  }
  return (
    <Chip
      tone={state === 'loading' ? 'warn' : 'neutral'}
      dot
      className={className}
      title={health?.error ?? (state === 'offline' ? 'GET /api/stt/health failed: is the backend running?' : 'Local Whisper speech-to-text')}
    >
      Whisper {model} · local · {label[state]}
    </Chip>
  )
}

/**
 * Where does the call audio go? Green = stays on this machine (on-device speech, local Whisper, scripted replay, typing),
 * amber = browser vendor cloud speech (dev only, synthetic calls).
 */
export function SttBadge({ mode, isLocal, listening, className }: SttBadgeProps) {
  if (mode === 'text') {
    return (
      <Chip tone="secure" dot className={className} title="Typed input: no audio is processed">
        Text input · no audio
      </Chip>
    )
  }
  if (mode === 'replay') {
    return (
      <Chip tone="secure" dot className={className} title="Synthetic call script streamed offline, no microphone">
        Scripted replay · offline
      </Chip>
    )
  }
  if (mode === 'whisper') return <WhisperBadge listening={listening} className={className} />
  const where = isLocal == null ? 'local/cloud on start' : isLocal ? 'on-device' : 'cloud · dev only'
  const tone = isLocal == null ? 'neutral' : isLocal ? 'secure' : 'warn'
  const title =
    isLocal === false
      ? 'Web Speech API without on-device English: audio is processed by the browser vendor. Synthetic calls only.'
      : isLocal
        ? 'On-device recognition: no audio leaves this machine.'
        : 'Decided when recording starts: on-device if English is installed in the browser, else cloud.'
  return (
    <Chip tone={tone} dot className={className} title={title}>
      {listening ? '● ' : ''}Browser speech · {SPEECH_LANG} · {where}
    </Chip>
  )
}
