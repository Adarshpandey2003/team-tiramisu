import { cx, fmtCountdown, fmtElapsed, fmtTime, toMs } from '../../lib/format'

export interface EtaCountdownProps {
  etaIso: string | null | undefined
  /** ISO time the patient arrived (status "arrived"), if known. */
  arrivedAt?: string | null
  now: number
  size?: 'sm' | 'xl'
  className?: string
}

/** Countdown to the ambulance's ETA; "Arrived HH:MM" once the door event is logged, overdue in amber. */
export function EtaCountdown({ etaIso, arrivedAt, now, size = 'sm', className }: EtaCountdownProps) {
  const eta = etaIso ? toMs(etaIso) : NaN
  const known = Number.isFinite(eta)
  const overdue = known && now > eta
  const big = size === 'xl'

  if (arrivedAt) {
    return (
      <div className={cx('flex flex-col', big ? 'gap-1' : 'items-end', className)}>
        <span className={cx('num font-bold text-secure', big ? 'text-5xl leading-none sm:text-6xl' : 'text-sm')}>
          {big ? `Arrived ${fmtTime(arrivedAt)}` : `IN ${fmtTime(arrivedAt)}`}
        </span>
        {big && known && <span className="text-sm text-ink-soft">ETA was {fmtTime(etaIso)}</span>}
      </div>
    )
  }

  if (!known) {
    return (
      <div className={cx('flex flex-col', !big && 'items-end', className)}>
        <span className={cx('num font-bold text-ink-muted', big ? 'text-5xl leading-none sm:text-6xl' : 'text-sm')}>
          ETA --:--
        </span>
        {big && <span className="text-sm text-ink-soft">No ETA in the pre-alert (no route to this hospital)</span>}
      </div>
    )
  }

  return (
    <div className={cx('flex flex-col', big ? 'gap-1' : 'items-end', className)}>
      <span
        aria-label={overdue ? 'ETA reached' : `Arrival in ${fmtCountdown(eta, now)}`}
        className={cx(
          'num font-bold',
          overdue ? 'text-warn' : big ? 'text-ink' : 'text-primary',
          big ? 'text-5xl leading-none sm:text-6xl' : 'text-sm',
        )}
      >
        ETA {fmtCountdown(eta, now)}
      </span>
      <span className={cx('text-ink-soft', big ? 'text-sm' : 'num text-[11px]')}>
        {overdue ? `due ${fmtTime(etaIso)} · overdue ${fmtElapsed(now - eta)}` : `at ${fmtTime(etaIso)}`}
      </span>
    </div>
  )
}
