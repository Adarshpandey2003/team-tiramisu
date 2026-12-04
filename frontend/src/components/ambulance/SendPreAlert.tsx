import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { getCase, sendPrealert } from '../../api/client'
import type { Case, Hospital, RelayRecord } from '../../api/types'
import { Button } from '../Button'
import { InlineError } from '../InlineError'
import { cx, fmtTime, truncateMiddle } from '../../lib/format'
import { upsertCase } from './caseCache'

const hospitalName = (hmap: Record<string, Hospital>, id: string | null | undefined) =>
  id ? (hmap[id]?.name ?? id) : '–'

/** The facts the sealed payload is built from; a later RACE/PATCH does not update an alert already sent. */
const factsKey = (c: Case) => JSON.stringify([c.race_score, c.lkw_iso, c.anticoagulants, c.age])

/**
 * "🔒 Send encrypted pre-alert to <hospital>". The backend seals the minimised payload with the target hospital's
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
  const [sentFacts, setSentFacts] = useState<string | null>(null) // facts at the last send from this tablet

  const recommendedId = c.decision?.recommended_hospital_id ?? c.target_hospital_id
  const targetId = override || recommendedId
  // where the last alert went: this session's record, else the server's prealert_hospital_id (survives reloads
  // and later re-decisions, unlike target_hospital_id which follows the recommendation)
  const sentId = record?.target_hospital_id ?? c.prealert_hospital_id
  const sentAt = record?.created_at ?? c.timestamps.prealert
  const isReroute = !!sentId && !!targetId && sentId !== targetId
  const stale = !!sentId && sentFacts !== null && sentFacts !== factsKey(c)
  const upToDate = !!sentId && sentId === targetId && !stale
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
      const facts = factsKey(c)
      const rec = await sendPrealert(c.id, targetId)
      setRecord(rec)
      setSentFacts(facts)
      // the ambulance room gets no prealert.* events; refresh the case for timestamps.prealert / prealert_hospital_id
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
    ? 'Choose a target hospital'
    : isReroute
      ? `🔒 Reroute pre-alert to ${targetName}`
      : sentId
        ? `🔒 Re-send pre-alert to ${targetName}`
        : `🔒 Send encrypted pre-alert to ${targetName}`

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="prealert-target" className="text-sm text-ink-soft">
          Target hospital
        </label>
        <select
          id="prealert-target"
          value={override}
          onChange={(e) => setOverride(e.target.value)}
          className="h-12 min-w-0 flex-1 rounded-card border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-primary"
        >
          <option value="">
            {recommendedId ? `Recommended: ${hospitalName(hmap, recommendedId)}` : 'No recommendation yet'}
          </option>
          {options
            .filter((h) => h.id !== recommendedId)
            .map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} · {h.thrombectomy ? 'thrombectomy' : 'stroke unit'}
              </option>
            ))}
        </select>
      </div>

      {isReroute ? (
        <InlineError
          tone="warn"
          error={`The pre-alert went to ${hospitalName(hmap, sentId)}. Sending now reroutes it to ${targetName}; the old alert is deleted.`}
        />
      ) : (
        stale && (
          <InlineError
            tone="warn"
            error={`RACE, LKW or anticoagulants changed after the pre-alert was sealed. Re-send so ${hospitalName(hmap, sentId)} sees the current values.`}
          />
        )
      )}

      <Button
        variant="secure"
        size="xl"
        block
        loading={sending}
        disabled={!targetId || closed}
        onClick={() => void send()}
      >
        {label}
      </Button>

      {error !== null && <InlineError error={error} />}

      {sentId ? (
        <div className={cx('rounded-card border p-4', upToDate ? 'border-secure/40 bg-secure-tint' : 'border-line bg-surface')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-sm font-semibold text-secure">
              🔒 Sealed for {hospitalName(hmap, sentId)}
            </span>
            <span className="num text-xs text-ink-soft">sent {fmtTime(sentAt)}</span>
          </div>
          <p className="mt-1 text-sm text-ink">
            Only {hospitalName(hmap, sentId)} can read this. No name, no address.
          </p>
          {record?.digest && (
            <p className="num mt-1 text-[11px] text-ink-muted" title="Salted SHA-256 digest (simulated public ledger)">
              ledger digest {truncateMiddle(record.digest)}
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-ink-soft">
          Only {targetName} will be able to read it. No name, no address, no phone: RACE, LVO flag, last known well,
          anticoagulants, age band, ETA and strategy only.
        </p>
      )}
    </div>
  )
}
