import { cx } from '../lib/format'

export type StatusDotState = 'ok' | 'warn' | 'error' | 'idle' | 'busy'

const color: Record<StatusDotState, string> = {
  ok: 'bg-secure',
  warn: 'bg-warn',
  error: 'bg-critical',
  idle: 'bg-ink-muted',
  busy: 'bg-primary',
}

export interface StatusDotProps {
  state: StatusDotState
  label?: string
  /** Animated halo (live / connecting). */
  pulse?: boolean
  className?: string
}

/** Small coloured status dot with optional mono label. */
export function StatusDot({ state, label, pulse, className }: StatusDotProps) {
  return (
    <span className={cx('inline-flex items-center gap-1.5', className)} title={label}>
      <span className="relative inline-flex size-2">
        {pulse && <span aria-hidden className={cx('tib-pulse absolute inset-0 rounded-full', color[state])} />}
        <span className={cx('relative inline-flex size-2 rounded-full', color[state])} />
      </span>
      {label && <span className="font-mono text-[11px] text-ink-soft">{label}</span>}
    </span>
  )
}
