import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { Activity, Check, DoorOpen, Syringe } from 'lucide-react'
import type { HospitalStatusEvent, StatusEvent } from '../../api/types'
import { fmtTime, toMs } from '../../lib/format'

export type { HospitalStatusEvent }

const HOSPITAL_EVENTS: { event: HospitalStatusEvent; label: string; done: string; icon: typeof DoorOpen; logs: string }[] = [
  { event: 'arrived', label: 'Patient arrived', done: 'Arrived', icon: DoorOpen, logs: 'the door time' },
  { event: 'needle', label: 'Lysis started', done: 'Lysis', icon: Syringe, logs: 'the needle time' },
  { event: 'groin', label: 'Thrombectomy started', done: 'Thrombectomy', icon: Activity, logs: 'the groin-puncture time' },
]

export interface StatusButtonsProps {
  status: Partial<Record<StatusEvent, string>>
  pendingEvent: HospitalStatusEvent | null
  error: string | null
  onEvent: (event: HospitalStatusEvent) => void
  /** Hospitals without thrombectomy capability never log a groin puncture. */
  canGroin: boolean
}

const minutesBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / 60000)

/** Door, needle and groin times: posted via the hospital status endpoint (minimal reply) and recorded on the ledger. The next step is the dark button. */
export function StatusButtons({ status, pendingEvent, error, onEvent, canGroin }: StatusButtonsProps) {
  const events = HOSPITAL_EVENTS.filter((e) => canGroin || e.event !== 'groin')
  const nextIdx = status.arrived ? events.findIndex((e) => !status[e.event]) : 0
  const kpis = [
    status.arrived && status.needle && `Door to needle ${minutesBetween(status.arrived, status.needle)} min`,
    status.arrived && status.groin && `Door to groin ${minutesBetween(status.arrived, status.groin)} min`,
  ].filter(Boolean)

  return (
    <div className="flex flex-col gap-2">
      {error && (
        <div role="alert">
          <Text type="supporting" color="inherit" className="text-error">
            Not logged: {error}
          </Text>
        </div>
      )}
      {/* Equal widths where the labels fit; a button wraps to the next line instead of cutting its label. */}
      <div className="flex flex-wrap gap-3" role="group" aria-label="Log a milestone">
        {events.map(({ event, label, done, icon, logs }, i) => {
          const at = status[event]
          return (
            <div key={event} className="min-w-fit flex-1">
              <Button
                size="lg"
                width="100%"
                variant={at ? 'ghost' : i === nextIdx ? 'primary' : 'secondary'}
                icon={<Icon icon={at ? Check : icon} size="sm" />}
                label={at ? `${done} ${fmtTime(at)}` : label}
                tooltip={at ? undefined : `Logs ${logs} now`}
                isLoading={pendingEvent === event}
                isDisabled={Boolean(at) || (pendingEvent !== null && pendingEvent !== event)}
                onClick={() => onEvent(event)}
              />
            </div>
          )
        })}
      </div>
      {kpis.length > 0 && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {kpis.join('. ')}.
        </Text>
      )}
    </div>
  )
}
