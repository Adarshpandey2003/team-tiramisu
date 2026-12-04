import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import type { CallInputMode } from '../../stt'

export interface SttBadgeProps {
  mode: CallInputMode
  /** From the speech provider after start; null = not started yet (unknown). */
  isLocal: boolean | null
}

/** Where the call audio goes, in one plain sentence: green stays on this machine, amber goes to a cloud (dev only). */
export function SttBadge({ mode, isLocal }: SttBadgeProps) {
  const [variant, text] =
    mode === 'text'
      ? (['success', 'Typed, no audio'] as const)
      : mode === 'replay'
        ? (['success', 'Offline demo, no microphone'] as const)
        : mode === 'whisper'
          ? (['neutral', 'Local Whisper is not enabled'] as const)
          : isLocal == null
            ? (['neutral', 'Audio route decided when recording starts'] as const)
            : isLocal
              ? (['success', 'Audio stays on this computer'] as const)
              : (['warning', 'Audio goes to the browser cloud, synthetic calls only'] as const)
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" maxLines={1}>
        {text}
      </Text>
    </span>
  )
}
