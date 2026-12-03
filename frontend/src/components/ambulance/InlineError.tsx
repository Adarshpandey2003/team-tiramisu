import type { ReactNode } from 'react'
import { ApiError } from '../../api/client'
import { cx } from '../../lib/format'

/** Human message for any thrown value (ApiError has a clean message already). */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return err.status === 0 ? 'Backend not reachable. Check the connection and try again.' : err.message
  }
  if (err instanceof Error) return err.message
  return 'Something went wrong.'
}

/** Small inline error/notice row (never a crash, never a modal). */
export function InlineError({
  error,
  action,
  tone = 'critical',
  className,
}: {
  error: unknown
  action?: ReactNode
  tone?: 'critical' | 'warn'
  className?: string
}) {
  return (
    <div
      role="alert"
      className={cx(
        'flex flex-wrap items-center justify-between gap-2 rounded-card border px-3 py-2 text-sm',
        tone === 'critical' ? 'border-critical/30 bg-critical-tint text-critical-strong' : 'border-warn/30 bg-warn-tint text-warn-strong',
        className,
      )}
    >
      <span>{typeof error === 'string' ? error : errorText(error)}</span>
      {action}
    </div>
  )
}
