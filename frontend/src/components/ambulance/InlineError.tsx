import { Banner } from '@astryxdesign/core/Banner'
import type { ReactNode } from 'react'
import { ApiError } from '../../api/client'

/** Human message for any thrown value (ApiError has a clean message already). */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    return err.status === 0 ? 'The backend is not reachable. Check the connection and try again.' : err.message
  }
  if (err instanceof Error) return err.message
  return 'Something went wrong.'
}

/** Inline error or notice (never a crash, never a modal). */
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
    <div className={className}>
      <Banner
        status={tone === 'critical' ? 'error' : 'warning'}
        title={typeof error === 'string' ? error : errorText(error)}
        endContent={action}
      />
    </div>
  )
}
