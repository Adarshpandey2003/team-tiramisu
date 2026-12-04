import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { useQueryClient } from '@tanstack/react-query'
import { Ambulance, Check, Hospital, MapPin } from 'lucide-react'
import { useState } from 'react'
import { postStatus } from '../../api/client'
import type { Case, CaseStatus, StatusEvent } from '../../api/types'
import { fmtTime } from '../../lib/format'
import { statusRank, upsertCase } from './caseCache'
import { errorText } from './InlineError'

const STEPS: { event: StatusEvent; status: CaseStatus; label: string; icon: typeof MapPin; time: (c: Case) => string | null }[] = [
  { event: 'on_scene', status: 'on_scene', label: 'On scene', icon: MapPin, time: (c) => c.timestamps.on_scene },
  { event: 'transporting', status: 'transporting', label: 'Transporting', icon: Ambulance, time: () => null },
  { event: 'arrived', status: 'arrived', label: 'Arrived', icon: Hospital, time: (c) => c.timestamps.arrived },
]

/** Bottom bar with the crew's three status buttons (POST /api/cases/{id}/status); the next step is the dark one. */
export function StatusBar({ c }: { c: Case }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState<StatusEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rank = statusRank(c.status)
  const closed = c.status === 'closed' || c.status === 'treated'
  const nextIdx = STEPS.findIndex((s) => statusRank(s.status) > rank)

  const send = async (event: StatusEvent) => {
    setBusy(event)
    setError(null)
    try {
      upsertCase(qc, await postStatus(c.id, event))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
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
      {/* Equal widths where the labels fit; on a phone a button wraps to the next line instead of cutting its label. */}
      <div className="mx-auto flex max-w-4xl flex-wrap gap-3" role="group" aria-label="Case status">
        {STEPS.map((s, i) => {
          const done = statusRank(s.status) <= rank
          const t = s.time(c)
          return (
            <div key={s.event} className="min-w-fit flex-1">
              <Button
                size="lg"
                width="100%"
                variant={done ? 'ghost' : i === nextIdx ? 'primary' : 'secondary'}
                icon={<Icon icon={done ? Check : s.icon} size="sm" />}
                label={done && t ? `${s.label} ${fmtTime(t)}` : s.label}
                isLoading={busy === s.event}
                isDisabled={done || closed || (busy !== null && busy !== s.event)}
                onClick={() => void send(s.event)}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
