import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { Text } from '@astryxdesign/core/Text'
import { useQueryClient } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import { useMemo, useState } from 'react'
import { getCase, sendPrealert } from '../../api/client'
import type { Case, Hospital, RelayRecord } from '../../api/types'
import { fmtTime, truncateMiddle } from '../../lib/format'
import { upsertCase } from './caseCache'
import { InlineError } from './InlineError'

const hospitalName = (hmap: Record<string, Hospital>, id: string | null | undefined) =>
  id ? (hmap[id]?.name ?? id) : '–'

const RECOMMENDED = 'recommended'

/**
 * "Send encrypted pre-alert to <hospital>". The backend seals the minimised payload with the target hospital's
 * public key; only that hospital can open it. Choosing another hospital (reroute) re-seals for it and deletes
 * the old alert. Mount with `key={case.id}`.
 */
export function SendPreAlert({
  c,
  hospitals,
  hmap,
}: {
  c: Case
  hospitals: Hospital[]
  hmap: Record<string, Hospital>
}) {
  const qc = useQueryClient()
  const [override, setOverride] = useState<string>('') // '' = follow the recommendation
  const [record, setRecord] = useState<RelayRecord | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const recommendedId = c.decision?.recommended_hospital_id ?? c.target_hospital_id
  const targetId = override || recommendedId
  // where the last alert went: this session's record, else the server's view after a reload
  const sentId = record?.target_hospital_id ?? (c.timestamps.prealert ? c.target_hospital_id : null)
  const sentAt = record?.created_at ?? c.timestamps.prealert
  const isReroute = !!sentId && !!targetId && sentId !== targetId
  const upToDate = !!sentId && sentId === targetId
  const closed = c.status === 'closed' || c.status === 'treated'

  const options = useMemo(() => {
    const eligible = hospitals.filter((h) => h.stroke_unit || h.thrombectomy)
    const strategyIds = new Set(c.decision?.strategies.map((s) => s.first_hospital_id) ?? [])
    const rank = (h: Hospital) => (h.id === recommendedId ? 0 : strategyIds.has(h.id) ? 1 : 2)
    return eligible.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'de'))
  }, [hospitals, c.decision, recommendedId])

  const send = async () => {
    if (!targetId) return
    setSending(true)
    setError(null)
    try {
      const rec = await sendPrealert(c.id, targetId)
      setRecord(rec)
      // the ambulance room gets no prealert.* events; refresh the case for timestamps.prealert / target
      try {
        upsertCase(qc, await getCase(c.id))
      } catch {
        /* the WebSocket or the 30 s refetch will catch up */
      }
    } catch (err) {
      setError(err)
    } finally {
      setSending(false)
    }
  }

  const targetName = hospitalName(hmap, targetId)
  const label = !targetId
    ? 'Choose a hospital'
    : isReroute
      ? `Reroute the pre-alert to ${targetName}`
      : upToDate
        ? `Send again to ${targetName}`
        : `Send encrypted pre-alert to ${targetName}`

  return (
    <div className="flex flex-col gap-4">
      <Selector
        label="Hospital"
        size="lg"
        width="100%"
        value={override || RECOMMENDED}
        onChange={(v) => setOverride(!v || v === RECOMMENDED ? '' : v)}
        options={[
          {
            value: RECOMMENDED,
            label: recommendedId ? `${hospitalName(hmap, recommendedId)} (recommended)` : 'No recommendation yet',
          },
          ...options
            .filter((h) => h.id !== recommendedId)
            .map((h) => ({ value: h.id, label: h.name, description: h.thrombectomy ? 'Thrombectomy centre' : 'Stroke unit' })),
        ]}
      />

      {isReroute && (
        <Banner
          status="warning"
          title={`The pre-alert went to ${hospitalName(hmap, sentId)}`}
          description={`Sending now reroutes it to ${targetName} and deletes the old one.`}
        />
      )}

      <Button
        variant={upToDate ? 'secondary' : 'primary'}
        size="lg"
        width="100%"
        icon={<Icon icon={Lock} size="sm" />}
        label={label}
        isLoading={sending}
        isDisabled={!targetId || closed}
        onClick={() => void send()}
      />

      {error !== null && <InlineError error={error} />}

      {sentId ? (
        <div className="flex flex-col gap-1 rounded-lg bg-success-muted p-4 text-on-success-muted" role="status">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <Icon icon={Lock} size="sm" color="inherit" />
              <Text weight="semibold" color="inherit">
                Sealed for {hospitalName(hmap, sentId)}
              </Text>
            </span>
            <Text type="supporting" color="inherit" hasTabularNumbers>
              Sent {fmtTime(sentAt)}
            </Text>
          </span>
          <Text color="inherit">Only {hospitalName(hmap, sentId)} can open it. It holds no name and no address.</Text>
          {record?.digest && (
            <Text type="supporting" color="inherit">
              Ledger entry <Text type="code" size="sm" color="inherit">{truncateMiddle(record.digest)}</Text>
            </Text>
          )}
        </div>
      ) : (
        <Text as="p" type="supporting" color="secondary">
          Only {targetName} can open it. It carries RACE, the large-vessel flag, last known well, blood thinners, an age
          band, the arrival time and the strategy. No name, no address, no phone number.
        </Text>
      )}
    </div>
  )
}
