import type { ReactNode } from 'react'
import { cx } from '../lib/format'

export interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  hint?: ReactNode
  action?: ReactNode
  className?: string
}

/** Centered placeholder for empty lists / not-yet-loaded panels. */
export function EmptyState({ icon, title, hint, action, className }: EmptyStateProps) {
  return (
    <div
      className={cx(
        'flex flex-col items-center justify-center gap-2 rounded-card border border-dashed border-line px-6 py-10 text-center',
        className,
      )}
    >
      {icon && (
        <div aria-hidden className="text-2xl text-ink-muted">
          {icon}
        </div>
      )}
      <div className="font-mono text-sm font-semibold text-ink">{title}</div>
      {hint && <div className="max-w-sm text-sm text-ink-soft">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
