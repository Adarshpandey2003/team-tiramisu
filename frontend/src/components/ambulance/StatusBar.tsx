import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { useQueryClient } from '@tanstack/react-query'
import { Ambulance, Check, HeartPulse, Hospital, MapPin, Phone } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { postStatus } from '../../api/client'
import type { Case, CaseStatus, StatusEvent } from '../../api/types'
import { cx, fmtTime } from '../../lib/format'
import { upsertCase } from './caseCache'
import { errorText } from './InlineError'

/** The one status step that comes next, by where the case stands; nothing once the patient is handed over. */
const NEXT: Partial<Record<CaseStatus, { event: StatusEvent; label: string; icon: typeof MapPin }>> = {
  new: { event: 'on_scene', label: 'Arrived on scene', icon: MapPin },
  dispatched: { event: 'on_scene', label: 'Arrived on scene', icon: MapPin },
  on_scene: { event: 'transporting', label: 'Start transport', icon: Ambulance },
  transporting: { event: 'arrived', label: 'Arrived at hospital', icon: Hospital },
}

/**
 * The crew's big buttons (POST /api/cases/{id}/status): the next step, calling back while on the way, and, given
 * onVitals (the map is showing), opening the vitals once the patient is with the crew. `assistant` (the case assistant's
 * button) sits at the right end of the bar.
 */
export function StatusBar({ c, onVitals, assistant }: { c: Case; onVitals?: () => void; assistant?: ReactNode }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const next = NEXT[c.status]
  // Calling back only helps on the way: on scene and on transport the patient is with the crew.
  const toPatient = c.status === 'new' || c.status === 'dispatched'
  const vitals = !toPatient && onVitals
  const phone = c.callback_number?.replace(/[^\d+]/g, '')

  const send = async (event: StatusEvent) => {
    setBusy(true)
    setError(null)
    try {
      upsertCase(qc, await postStatus(c.id, event))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="shrink-0 border-t border-border bg-surface px-4 py-3">
      {error && (
        <div role="alert" className="mb-2 text-center">
          <Text type="supporting" color="inherit" className="text-error">
            Status not sent: {error}
          </Text>
        </div>
      )}
      <div className="flex items-center gap-3">
        {/* As wide as the assistant's button, so the case actions stay centred in the bar. */}
        {assistant && <span aria-hidden className="hidden w-14 shrink-0 sm:block" />}
        <div className={cx('tib-crew-actions mx-auto grid min-w-0 flex-1 gap-3', toPatient || vitals ? 'max-w-5xl grid-cols-1 sm:grid-cols-2' : 'max-w-md grid-cols-1')} role="group" aria-label="Case actions">
        {next ? (
          <Button size="lg" width="100%" variant="primary" icon={<Icon icon={next.icon} />} label={next.label} isLoading={busy} onClick={() => void send(next.event)} />
        ) : (
          <Button size="lg" width="100%" variant="ghost" icon={<Icon icon={Check} />} label={`Handed over ${fmtTime(c.timestamps.arrived)}`} isDisabled />
        )}
        {toPatient && (
          <Button
            size="lg"
            width="100%"
            variant="secondary"
            icon={<Icon icon={Phone} />}
            label={phone ? 'Call patient' : 'No phone number'}
            href={phone ? `tel:${phone}` : undefined}
            isDisabled={!phone}
          />
        )}
        {vitals && <Button size="lg" width="100%" variant="secondary" icon={<Icon icon={HeartPulse} />} label="Update vitals" onClick={vitals} />}
        </div>
        {assistant}
      </div>
    </div>
  )
}
