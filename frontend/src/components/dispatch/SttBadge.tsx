import { Chip } from '../Chip'
import type { CallInputMode } from '../../stt'
import { SPEECH_LANG } from '../../stt'

export interface SttBadgeProps {
  mode: CallInputMode
  /** From the speech provider after start; null = not started yet (unknown). */
  isLocal: boolean | null
  listening?: boolean
  className?: string
}

/**
 * Where does the call audio go? Green = stays on this machine (on-device speech, scripted replay, typing),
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
  if (mode === 'whisper') {
    return (
      <Chip tone="neutral" dot className={className} title="Local Whisper STT (P2) is not enabled in this build">
        Whisper · local · not enabled
      </Chip>
    )
  }
  const where = isLocal == null ? 'local/cloud on start' : isLocal ? 'on-device' : 'cloud · dev only'
  const tone = isLocal == null ? 'neutral' : isLocal ? 'secure' : 'warn'
  const title =
    isLocal === false
      ? 'Web Speech API without on-device German: audio is processed by the browser vendor. Synthetic calls only.'
      : isLocal
        ? 'On-device recognition: no audio leaves this machine.'
        : 'Decided when recording starts: on-device if German is installed in the browser, else cloud.'
  return (
    <Chip tone={tone} dot className={className} title={title}>
      {listening ? '● ' : ''}Browser speech · {SPEECH_LANG} · {where}
    </Chip>
  )
}
