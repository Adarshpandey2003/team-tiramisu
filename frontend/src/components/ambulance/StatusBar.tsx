import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { useQueryClient } from '@tanstack/react-query'
import { Ambulance, Check, Hospital, MapPin, Phone } from 'lucide-react'
import { useState } from 'react'
import { postStatus } from '../../api/client'
import type { Case, CaseStatus, StatusEvent } from '../../api/types'
import { fmtTime } from '../../lib/format'
import { upsertCase } from './caseCache'
import { errorText } from './InlineError'

/** The one status step that comes next, by where the case stands; nothing once the patient is handed over. */
const NEXT: Partial<Record<CaseStatus, { event: StatusEvent; label: string; icon: typeof MapPin }>> = {
  new: { event: 'on_scene', label: 'Arrived on scene', icon: MapPin },
  dispatched: { event: 'on_scene', label: 'Arrived on scene', icon: MapPin },
  on_scene: { event: 'transporting', label: 'Start transport', icon: Ambulance },
  transporting: { event: 'arrived', label: 'Arrived at hospital', icon: Hospital },
}

/** The crew's two big buttons (POST /api/cases/{id}/status): the next step on the left, calling back on the right. */
export function StatusBar({ c }: { c: Case }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const next = NEXT[c.status]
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
      <div className="tib-crew-actions mx-auto grid max-w-5xl grid-cols-2 gap-3" role="group" aria-label="Case actions">
        {next ? (
          <Button size="lg" width="100%" variant="primary" icon={<Icon icon={next.icon} />} label={next.label} isLoading={busy} onClick={() => void send(next.event)} />
        ) : (
          <Button size="lg" width="100%" variant="ghost" icon={<Icon icon={Check} />} label={`Handed over ${fmtTime(c.timestamps.arrived)}`} isDisabled />
        )}
        <Button
          size="lg"
          width="100%"
          variant="secondary"
          icon={<Icon icon={Phone} />}
          label={phone ? 'Call patient' : 'No phone number'}
          href={phone ? `tel:${phone}` : undefined}
          isDisabled={!phone}
        />
      </div>
    </div>
  )
}
