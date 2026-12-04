import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import type { LlmHealth } from '../api/types'
import { useLlmHealth } from '../hooks/useLlmHealth'

export interface ModelBadgeProps {
  /** Pass health explicitly (e.g. from an ExtractResponse); otherwise `useLlmHealth()` is used. */
  health?: Pick<LlmHealth, 'model' | 'is_local'> & Partial<Pick<LlmHealth, 'ok' | 'latency_ms' | 'provider'>>
  /** Show the response time when known. */
  showLatency?: boolean
}

/** Which language model read the call and where it runs: green on this server, amber in a cloud API (dev only). */
export function ModelBadge({ health, showLatency }: ModelBadgeProps) {
  const q = useLlmHealth()
  const h = health ?? q.data
  const failing = h?.ok === false
  const variant = !h ? (q.isError ? 'error' : 'neutral') : failing ? 'error' : h.is_local ? 'success' : 'warning'
  const text = !h
    ? q.isError
      ? 'Language model unavailable'
      : 'Checking the language model'
    : `${h.model}, ${h.is_local ? 'runs on our server' : 'cloud API, synthetic calls only'}${
        showLatency && h.latency_ms != null ? `, ${(h.latency_ms / 1000).toFixed(1)} s` : ''
      }${failing ? ', not responding' : ''}`
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" maxLines={1}>
        {text}
      </Text>
    </span>
  )
}
