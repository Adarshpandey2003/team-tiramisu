import { cx, fmtTime, TIMELINE_STEPS, type TimelineStepKey } from '../lib/format'

export interface TimelineProps {
  /** Current step (blue). Steps before it render as done, after it as pending. */
  active: TimelineStepKey
  /** Optional ISO timestamps shown as HH:MM under each label. */
  times?: Partial<Record<TimelineStepKey, string | null>>
  /** Override labels, e.g. `{ call: 'Emergency call' }`. */
  labels?: Partial<Record<TimelineStepKey, string>>
  /** Smaller variant for top bars / cards. */
  compact?: boolean
  className?: string
}

/** Horizontal stepper Onset → Call → On scene → Routing → Door → Treatment. */
export function Timeline({ active, times, labels, compact, className }: TimelineProps) {
  const activeIdx = TIMELINE_STEPS.findIndex((s) => s.key === active)
  return (
    <ol className={cx('flex w-full items-start', className)} aria-label="Stroke chain timeline">
      {TIMELINE_STEPS.map((step, i) => {
        const state = i < activeIdx ? 'done' : i === activeIdx ? 'active' : 'pending'
        const time = times?.[step.key]
        return (
          <li
            key={step.key}
            className="relative flex flex-1 flex-col items-center text-center"
            aria-current={state === 'active' ? 'step' : undefined}
          >
            {i > 0 && (
              <span
                aria-hidden
                className={cx(
                  'absolute right-1/2 h-px w-full',
                  compact ? 'top-[5px]' : 'top-[7px]',
                  i <= activeIdx ? 'bg-ink' : 'bg-line',
                )}
              />
            )}
            <span
              aria-hidden
              className={cx(
                'relative z-10 rounded-full border-2',
                compact ? 'size-3' : 'size-4',
                state === 'done' && 'border-ink bg-ink',
                state === 'active' && 'border-primary bg-primary ring-4 ring-primary-tint',
                state === 'pending' && 'border-line-strong bg-canvas',
              )}
            />
            <span
              className={cx(
                'mt-1.5 font-mono uppercase tracking-wider',
                compact ? 'text-[9px]' : 'text-[11px]',
                state === 'active' ? 'font-bold text-primary' : state === 'done' ? 'text-ink' : 'text-ink-muted',
              )}
            >
              {labels?.[step.key] ?? step.label}
            </span>
            {time && !compact && <span className="num text-[11px] text-ink-soft">{fmtTime(time)}</span>}
          </li>
        )
      })}
    </ol>
  )
}
