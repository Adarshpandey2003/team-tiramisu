import { Badge } from '@astryxdesign/core/Badge'
import { Text } from '@astryxdesign/core/Text'
import { fmtCountdown, fmtTime, toMs } from '../../lib/format'

export interface EtaCountdownProps {
  etaIso: string | null | undefined
  /** ISO time the patient arrived (status "arrived"), if known. */
  arrivedAt?: string | null
  now: number
  /** `row` for the inbox, `hero` for the top of the alert. */
  size?: 'row' | 'hero'
}

/** Time until the ambulance arrives: a countdown, an amber "late" badge once the ETA passes, green once it has arrived. */
export function EtaCountdown({ etaIso, arrivedAt, now, size = 'row' }: EtaCountdownProps) {
  const eta = etaIso ? toMs(etaIso) : NaN
  const known = Number.isFinite(eta)
  const late = known && now > eta
  const lateMin = Math.round((now - eta) / 60000)
  const lateBadge = late && !arrivedAt ? <Badge variant="warning" label={lateMin < 1 ? 'Due now' : `${lateMin} min late`} /> : null
  const hero = size === 'hero'

  const lead = arrivedAt ? 'Arrived' : !known ? 'Arrival time' : late ? 'Was due at' : 'Arrives in'
  const digits = arrivedAt ? fmtTime(arrivedAt) : !known ? '--:--' : late ? fmtTime(etaIso) : fmtCountdown(eta, now)
  const tone = arrivedAt ? 'text-success' : undefined

  if (!hero) {
    return (
      <span className="flex flex-col items-end gap-0.5">
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {late && !arrivedAt ? `Due ${digits}` : lead}
        </Text>
        {lateBadge ?? (
          <Text weight="semibold" hasTabularNumbers color={tone ? 'inherit' : 'primary'} className={tone}>
            {digits}
          </Text>
        )}
      </span>
    )
  }

  return (
    <div className="flex flex-col items-start gap-1" role="timer" aria-live="off" aria-label={`${lead} ${digits}`}>
      <Text type="label" color="secondary">
        {lead}
      </Text>
      <Text type="display-1" weight="semibold" hasTabularNumbers color={tone ? 'inherit' : 'primary'} className={tone}>
        {digits}
      </Text>
      {lateBadge ?? (
        <Text color="secondary">
          {arrivedAt ? (known ? `Expected at ${fmtTime(etaIso)}` : 'At the door') : !known ? 'Not in the pre-alert: no route to this hospital' : `at ${fmtTime(etaIso)}`}
        </Text>
      )}
    </div>
  )
}
