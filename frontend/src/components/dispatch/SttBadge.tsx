import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import type { CallInputMode } from '../../stt'
import { shortModelName, useWhisperHealth, useWhisperStats } from './useWhisperHealth'

export interface SttBadgeProps {
  mode: CallInputMode
  /** From the speech provider after start; null = not started yet (unknown). */
  isLocal: boolean | null
}

function Line({ variant, text }: { variant: 'success' | 'warning' | 'neutral'; text: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" maxLines={1}>
        {text}
      </Text>
    </span>
  )
}

/** Local Whisper: model, device and the last phrase's server latency once loaded. */
function WhisperLine() {
  const { state, health } = useWhisperHealth(true)
  const live = useWhisperStats()
  const model = shortModelName(live.model ?? health?.model)
  const device = live.device ?? health?.device
  if (state === 'ready' || live.device) {
    const latency = live.lastLatencyMs != null ? `, ${live.lastLatencyMs} ms` : ''
    return <Line variant="success" text={`Whisper ${model} on this computer${device ? ` (${device})` : ''}${latency}`} />
  }
  const label = { checking: 'checking', loading: 'loading the model', unavailable: 'unavailable', offline: 'backend offline' }[state]
  return <Line variant={state === 'loading' || state === 'checking' ? 'neutral' : 'warning'} text={`Local Whisper ${label}`} />
}

/** Where the call audio goes, in one plain sentence: green stays on this machine, amber goes to a cloud (dev only). */
export function SttBadge({ mode, isLocal }: SttBadgeProps) {
  if (mode === 'whisper') return <WhisperLine />
  const [variant, text] =
    mode === 'text'
      ? (['success', 'Typed, no audio'] as const)
      : mode === 'replay'
        ? (['success', 'Offline demo, no microphone'] as const)
        : isLocal == null
          ? (['neutral', 'Audio route decided when recording starts'] as const)
          : isLocal
            ? (['success', 'Audio stays on this computer'] as const)
            : (['warning', 'Audio goes to the browser cloud, synthetic calls only'] as const)
  return <Line variant={variant} text={text} />
}
