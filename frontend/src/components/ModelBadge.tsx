import type { LlmHealth } from '../api/types'
import { useLlmHealth } from '../hooks/useLlmHealth'
import { Chip } from './Chip'

export interface ModelBadgeProps {
  /** Pass health explicitly (e.g. from an ExtractResponse); otherwise `useLlmHealth()` is used. */
  health?: Pick<LlmHealth, 'model' | 'is_local'> & Partial<Pick<LlmHealth, 'ok' | 'latency_ms' | 'provider'>>
  /** Show latency in ms when known. */
  showLatency?: boolean
  className?: string
}

/**
 * Active LLM badge: green "gemma3n:e4b · local" or amber "deepseek-chat · cloud · dev only".
 * Red when the provider health check fails.
 */
export function ModelBadge({ health, showLatency, className }: ModelBadgeProps) {
  const q = useLlmHealth()
  const h = health ?? q.data
  if (!h) {
    return (
      <Chip tone={q.isError ? 'critical' : 'neutral'} dot className={className}>
        {q.isError ? 'model · unavailable' : 'model · …'}
      </Chip>
    )
  }
  const failing = h.ok === false
  const tone = failing ? 'critical' : h.is_local ? 'secure' : 'warn'
  const where = h.is_local ? 'local' : 'cloud · dev only'
  const latency = showLatency && h.latency_ms != null ? ` · ${Math.round(h.latency_ms)} ms` : ''
  const title = `LLM provider: ${h.provider ?? '?'} — ${h.is_local ? 'runs locally, no data leaves the system' : 'third-party cloud API, synthetic data only'}${failing ? ' (health check failing)' : ''}`
  return (
    <Chip tone={tone} dot title={title} className={className}>
      {h.model} · {where}
      {latency}
    </Chip>
  )
}
