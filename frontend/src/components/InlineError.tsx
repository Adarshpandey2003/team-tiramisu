import type { ReactNode } from 'react'
import { cx } from '../lib/format'
import { errorText } from './errorText'

export interface InlineErrorProps {
  /** A string is shown as-is; anything else goes through `errorText()`. */
  error: unknown
  /** Optional trailing control, e.g. a small Retry button. */
  action?: ReactNode
  tone?: 'critical' | 'warn'
  className?: string
}

/** Small inline error/notice row (never a crash, never a modal). */
export function InlineError({ error, action, tone = 'critical', className }: InlineErrorProps) {
  return (
    <div
      role="alert"
      className={cx(
        'flex flex-wrap items-center justify-between gap-2 rounded-card border px-3 py-2 text-sm',
        tone === 'critical'
          ? 'border-critical/30 bg-critical-tint text-critical-strong'
          : 'border-warn/30 bg-warn-tint text-warn-strong',
        className,
      )}
    >
      <span className="min-w-0">{typeof error === 'string' ? error : errorText(error)}</span>
      {action}
    </div>
  )
}
