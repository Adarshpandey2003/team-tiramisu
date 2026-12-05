// RN take on team-tiramisu/frontend/src/components/ModelBadge.tsx: who answered and where it ran.
// 🟢 MedGemma on this phone · backend LLM (local server or cloud API) · deterministic rules.
import { View } from 'react-native'
import type { AnsweredBy } from '../assistant/useCrewAssistant'
import { useLlm } from '../llm/LlmProvider'
import { fmtTime } from '../shared/lib/format'
import { StatusDot, type DotVariant } from '../ui/Misc'
import { Text } from '../ui/Text'

export function answerLabel(by: AnsweredBy): { text: string; variant: DotVariant } {
  const secs = by.ms !== undefined ? `, ${(by.ms / 1000).toFixed(1)} s` : ''
  if (by.source === 'device')
    return { text: `🟢 ${by.model}, on this phone${secs}${by.staleFactsAt ? `, facts from ${fmtTime(by.staleFactsAt)} (backend offline)` : ''}`, variant: 'success' }
  if (by.source === 'rules') return { text: `Fixed rules on the backend${secs}`, variant: 'neutral' }
  return { text: `${by.model}, ${by.is_local ? 'runs on our server' : 'cloud API, synthetic calls only'}${secs}`, variant: by.is_local ? 'success' : 'warning' }
}

/** Under the assistant's title: the last answer's source, else what will answer next. */
export function ModelBadge({ answeredBy }: { answeredBy?: AnsweredBy | null }) {
  const llm = useLlm()
  const { text, variant } = answeredBy
    ? answerLabel(answeredBy)
    : llm.status === 'ready'
      ? { text: `🟢 ${llm.name} ready on this phone`, variant: 'success' as const }
      : llm.status === 'loading'
        ? { text: `${llm.name} loading on this phone…`, variant: 'neutral' as const }
        : llm.status === 'unsupported'
          ? { text: 'On-device model needs the dev build: the backend answers', variant: 'warning' as const }
          : { text: 'On-device model not loaded: the backend answers', variant: 'warning' as const }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" maxLines={2} style={{ flexShrink: 1 }}>
        {text}
      </Text>
    </View>
  )
}
