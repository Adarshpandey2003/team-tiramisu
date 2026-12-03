import { useNow } from '../hooks/useNow'
import { cx, fmtElapsed, fmtMinutes, fmtTime, toMs } from '../lib/format'

export interface LkwClockProps {
  /** Last-known-well as ISO string; null = unknown (shows dashes). */
  lkwIso: string | null | undefined
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Label above the clock. Default "Since last known well". */
  label?: string
  /** Lysis window in minutes (default 270 = 4.5 h). */
  windowMin?: number
  /** Hide the progress bar / caption (e.g. inline in a top bar). */
  bare?: boolean
  /** Provide an external clock (epoch ms) to sync several components; default ticks every second. */
  now?: number
  className?: string
}

const sizeClass = {
  sm: 'text-lg',
  md: 'text-3xl',
  lg: 'text-5xl',
  xl: 'text-7xl',
} as const

const WARN_BEFORE_MIN = 90 // amber in the last 90 min of the lysis window

/**
 * The brand element: big tabular clock "time since last-known-well" with a bar to the 4.5 h lysis window.
 * Colour: ink → amber (last 90 min of the window) → red (window closed).
 */
export function LkwClock({
  lkwIso,
  size = 'lg',
  label = 'Since last known well',
  windowMin = 270,
  bare,
  now: nowProp,
  className,
}: LkwClockProps) {
  const ticking = useNow(nowProp === undefined ? 1000 : 0)
  const now = nowProp ?? ticking
  const lkwMs = lkwIso ? toMs(lkwIso) : NaN
  const known = Number.isFinite(lkwMs)
  const elapsedMs = known ? Math.max(0, now - lkwMs) : NaN
  const elapsedMin = elapsedMs / 60000
  const remainingMin = windowMin - elapsedMin
  const phase: 'unknown' | 'ok' | 'warn' | 'closed' = !known
    ? 'unknown'
    : remainingMin <= 0
      ? 'closed'
      : remainingMin <= WARN_BEFORE_MIN
        ? 'warn'
        : 'ok'
  const pct = known ? Math.min(100, (elapsedMin / windowMin) * 100) : 0

  const textTone = {
    unknown: 'text-ink-muted',
    ok: 'text-ink',
    warn: 'text-warn',
    closed: 'text-critical',
  }[phase]
  const barTone = { unknown: 'bg-line', ok: 'bg-primary', warn: 'bg-warn', closed: 'bg-critical' }[phase]

  const caption = {
    unknown: 'LKW unknown — ask when the patient was last seen well',
    ok: `Lysis window: ${fmtMinutes(remainingMin)} left`,
    warn: `Lysis window closing: ${fmtMinutes(remainingMin)} left`,
    closed: 'Lysis window (4.5 h) closed · thrombectomy up to 24 h',
  }[phase]

  return (
    <div className={cx('min-w-0', className)} role="timer" aria-label={`${label}: ${known ? fmtElapsed(elapsedMs) : 'unknown'}`}>
      {!bare && (
        <div className="flex items-baseline justify-between gap-3">
          <span className="eyebrow">{label}</span>
          {known && <span className="num text-[11px] text-ink-soft">LKW {fmtTime(lkwMs)}</span>}
        </div>
      )}
      <div className={cx('num font-bold leading-none tracking-tight', sizeClass[size], textTone, !bare && 'mt-1')}>
        {known ? fmtElapsed(elapsedMs) : '--:--:--'}
      </div>
      {!bare && (
        <>
          <div className="relative mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface ring-1 ring-line">
            <div className={cx('h-full rounded-full transition-[width] duration-1000', barTone)} style={{ width: `${pct}%` }} />
            {[60, 120, 180, 240].map((m) => (
              <span
                key={m}
                aria-hidden
                className="absolute top-0 h-full w-px bg-line-strong"
                style={{ left: `${(m / windowMin) * 100}%` }}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between gap-2 font-mono text-[11px]">
            <span className={phase === 'ok' || phase === 'unknown' ? 'text-ink-soft' : textTone}>{caption}</span>
            <span className="num text-ink-muted">4.5 h</span>
          </div>
        </>
      )}
    </div>
  )
}
