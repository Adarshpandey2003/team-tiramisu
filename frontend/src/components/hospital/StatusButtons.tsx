import type { StatusEvent } from '../../api/types'
import { Button } from '../Button'
import { fmtTime } from '../../lib/format'

export type HospitalStatusEvent = Extract<StatusEvent, 'arrived' | 'needle' | 'groin'>

const HOSPITAL_EVENTS: { event: HospitalStatusEvent; label: string; done: string }[] = [
  { event: 'arrived', label: 'Patient arrived', done: 'Arrived' },
  { event: 'needle', label: 'Needle (lysis)', done: 'Needle' },
  { event: 'groin', label: 'Groin puncture', done: 'Groin' },
]

export interface StatusButtonsProps {
  status: Partial<Record<StatusEvent, string>>
  pendingEvent: HospitalStatusEvent | null
  error: string | null
  onEvent: (event: HospitalStatusEvent) => void
  /** Hospitals without thrombectomy capability never log a groin puncture. */
  canGroin: boolean
}

/** Door / needle / groin milestones, posted to POST /api/cases/{id}/status and hashed onto the ledger. */
export function StatusButtons({ status, pendingEvent, error, onEvent, canGroin }: StatusButtonsProps) {
  const arrived = Boolean(status.arrived)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-ink-soft">Log clinical milestones:</span>
        <div className="flex flex-wrap gap-2">
          {HOSPITAL_EVENTS.filter((e) => canGroin || e.event !== 'groin').map(({ event, label, done }) => {
            const at = status[event]
            const next = event === 'arrived' ? !arrived : arrived && !at
            return (
              <Button
                key={event}
                variant={at ? 'secure' : next ? 'primary' : 'secondary'}
                loading={pendingEvent === event}
                disabled={Boolean(at) || (pendingEvent !== null && pendingEvent !== event)}
                onClick={() => onEvent(event)}
                title={at ? `${done} logged at ${fmtTime(at)}` : undefined}
              >
                {at ? `✓ ${done} ${fmtTime(at)}` : label}
              </Button>
            )
          })}
        </div>
      </div>
      {!arrived && <p className="text-xs text-ink-muted">Needle and groin can also be logged directly if arrival was missed.</p>}
      {error && (
        <p role="alert" className="rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-sm text-critical">
          {error}
        </p>
      )}
    </div>
  )
}
