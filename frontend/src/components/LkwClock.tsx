import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Text } from '@astryxdesign/core/Text'
import { useNow } from '../hooks/useNow'
import { cx, fmtElapsed, fmtMinutes, fmtTime, toMs } from '../lib/format'

export interface LkwClockProps {
  /** Last-known-well as ISO string; null = unknown (shows dashes). */
  lkwIso: string | null | undefined
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Label above the clock. */
  label?: string
  /** Lysis window in minutes (default 270 = 4.5 h). */
  windowMin?: number
  /** Only the digits (e.g. inline in a toolbar). */
  bare?: boolean
  /** External clock (epoch ms) to sync several components; default ticks every second. */
  now?: number
  className?: string
}

const DIGITS = {
  sm: { type: 'large', weight: 'semibold' },
  md: { type: 'display-3', weight: undefined },
  lg: { type: 'display-2', weight: undefined },
  xl: { type: 'display-1', weight: undefined },
} as const

const WARN_BEFORE_MIN = 90 // the last 90 min of the lysis window

export type LkwPhase = 'unknown' | 'ok' | 'warn' | 'closed'

export function lkwPhase(lkwIso: string | null | undefined, now: number, windowMin = 270): LkwPhase {
  const ms = lkwIso ? toMs(lkwIso) : NaN
  if (!Number.isFinite(ms)) return 'unknown'
  const left = windowMin - (now - ms) / 60000
  return left <= 0 ? 'closed' : left <= WARN_BEFORE_MIN ? 'warn' : 'ok'
}

/**
 * The brand element: time since the patient was last known well, against the 4.5 h thrombolysis window.
 * The state is spelled out in the caption, never carried by colour alone.
 */
export function LkwClock({ lkwIso, size = 'lg', label = 'Since last known well', windowMin = 270, bare, now: nowProp, className }: LkwClockProps) {
  const ticking = useNow(nowProp === undefined ? 1000 : 0)
  const now = nowProp ?? ticking
  const lkwMs = lkwIso ? toMs(lkwIso) : NaN
  const known = Number.isFinite(lkwMs)
  const elapsedMs = known ? Math.max(0, now - lkwMs) : NaN
  const elapsedMin = elapsedMs / 60000
  const remainingMin = windowMin - elapsedMin
  const phase = lkwPhase(lkwIso, now, windowMin)

  const tone = { unknown: 'text-secondary', ok: 'text-primary', warn: 'text-primary', closed: 'text-error' }[phase]
  const caption = {
    unknown: 'Unknown. Ask when the patient was last seen well.',
    ok: `Thrombolysis window: ${fmtMinutes(remainingMin)} left`,
    warn: `Thrombolysis window closing: ${fmtMinutes(remainingMin)} left`,
    closed: 'Thrombolysis window (4.5 h) has closed. Thrombectomy stays possible up to 24 h.',
  }[phase]
  const digits = DIGITS[size]

  const clock = (
    <Text type={digits.type} weight={digits.weight} hasTabularNumbers color="inherit" className={tone}>
      {known ? fmtElapsed(elapsedMs) : '--:--:--'}
    </Text>
  )

  if (bare) {
    return (
      <span role="timer" aria-label={`${label}: ${known ? fmtElapsed(elapsedMs) : 'unknown'}`} className={className}>
        {clock}
      </span>
    )
  }

  return (
    <div role="timer" aria-label={`${label}: ${known ? fmtElapsed(elapsedMs) : 'unknown'}`} className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <Text type="label" color="secondary">
          {label}
        </Text>
        {known && (
          <Text type="supporting" color="secondary" hasTabularNumbers>
            Last known well {fmtTime(lkwMs)}
          </Text>
        )}
      </div>
      {clock}
      <ProgressBar
        label="Thrombolysis window used"
        isLabelHidden
        value={known ? Math.min(windowMin, elapsedMin) : 0}
        max={windowMin}
        variant={{ unknown: 'neutral', ok: 'accent', warn: 'warning', closed: 'error' }[phase] as 'neutral' | 'accent' | 'warning' | 'error'}
      />
      <Text
        type="supporting"
        color={phase === 'ok' || phase === 'unknown' ? 'secondary' : 'inherit'}
        className={phase === 'warn' ? 'text-on-warning-muted' : phase === 'closed' ? 'text-error' : undefined}
      >
        {caption}
      </Text>
    </div>
  )
}
