import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, deleteCase, dispatchCase, listCases, queryKeys, type DeleteResult } from '../../api/client'
import type { Case, CaseStatus, WsEvent } from '../../api/types'
import { useHospitalMap, useUnits } from '../../hooks/useHospitals'
import { useNow } from '../../hooks/useNow'
import { useSocket } from '../../hooks/useSocket'
import { cx, fmtRelative, fmtStatus, fmtTime } from '../../lib/format'
import { fmtLatLng } from '../../lib/geo'
import { Button } from '../Button'
import { Card } from '../Card'
import { Chip, type ChipTone } from '../Chip'
import { EmptyState } from '../EmptyState'
import { StatusDot } from '../StatusDot'
import { removeCase, sortCases, unitsByDistance, upsertCase } from './caseCache'

const STATUS_TONE: Record<CaseStatus, ChipTone> = {
  new: 'warn',
  dispatched: 'primary',
  on_scene: 'primary',
  transporting: 'primary',
  arrived: 'secure',
  treated: 'secure',
  closed: 'neutral',
}

export interface ActiveCasesProps {
  /** Highlight the case created in the current call. */
  currentCaseId?: string | null
  /** Called when a case is erased (so the page can drop its reference). */
  onErased?: (caseId: string) => void
  index?: number
  className?: string
}

/** All cases (GET /api/cases), kept live via the dispatch WebSocket, with GDPR erasure. */
export function ActiveCases({ currentCaseId, onErased, index = 7, className }: ActiveCasesProps) {
  const qc = useQueryClient()
  const hmap = useHospitalMap()
  const units = useUnits()
  const now = useNow(15_000)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [erased, setErased] = useState<DeleteResult | null>(null)

  const cases = useQuery({
    queryKey: queryKeys.cases,
    queryFn: ({ signal }) => listCases(signal),
  })

  const onEvent = useCallback(
    (e: WsEvent) => {
      if (e.type === 'hello') {
        qc.invalidateQueries({ queryKey: queryKeys.cases })
        return
      }
      if (e.type === 'case.deleted' && e.case_id) {
        qc.setQueryData<Case[]>(queryKeys.cases, (old) => removeCase(old, e.case_id!))
        qc.removeQueries({ queryKey: queryKeys.case(e.case_id), exact: true })
        return
      }
      const c = e.data?.case as Case | undefined
      if (c && typeof c === 'object' && 'id' in c) {
        qc.setQueryData(queryKeys.case(c.id), c)
        qc.setQueryData<Case[]>(queryKeys.cases, (old) => upsertCase(old, c))
      } else if (e.case_id) {
        qc.invalidateQueries({ queryKey: queryKeys.cases })
      }
    },
    [qc],
  )
  const ws = useSocket('dispatch', 'main', onEvent)

  const erase = useMutation({
    mutationFn: (id: string) => deleteCase(id),
    onSuccess: (res, id) => {
      setConfirmId(null)
      setErased(res)
      qc.setQueryData<Case[]>(queryKeys.cases, (old) => removeCase(old, id))
      qc.removeQueries({ queryKey: queryKeys.case(id), exact: true })
      onErased?.(id)
    },
  })

  const dispatchNearest = useMutation({
    mutationFn: ({ id, unitId }: { id: string; unitId: string }) => dispatchCase(id, unitId),
    onSuccess: (c) => {
      qc.setQueryData(queryKeys.case(c.id), c)
      qc.setQueryData<Case[]>(queryKeys.cases, (old) => upsertCase(old, c))
    },
  })

  // Confirmation and the erasure receipt expire on their own.
  useEffect(() => {
    if (!confirmId) return
    const t = window.setTimeout(() => setConfirmId(null), 5000)
    return () => window.clearTimeout(t)
  }, [confirmId])
  useEffect(() => {
    if (!erased) return
    const t = window.setTimeout(() => setErased(null), 8000)
    return () => window.clearTimeout(t)
  }, [erased])

  const list = useMemo(() => sortCases(cases.data ?? []), [cases.data])
  const open = list.filter((c) => c.status !== 'closed').length
  const live = ws.state === 'open'

  return (
    <Card
      index={index}
      eyebrow="Active cases"
      className={className}
      actions={
        <>
          <span className="font-mono text-[11px] text-ink-soft">
            {open} open · {list.length} total
          </span>
          <StatusDot
            state={live ? 'ok' : ws.state === 'idle' ? 'idle' : 'warn'}
            label={live ? 'Live' : ws.state === 'connecting' ? 'Connecting' : 'Reconnecting'}
            pulse={!live}
          />
        </>
      }
    >
      {erased && (
        <p role="status" className="mb-3 rounded-card border border-secure/30 bg-secure-tint px-3 py-2 text-xs text-secure">
          Erased {erased.case_id}: case record {erased.erased.case ? 'removed' : 'not found'}, {erased.erased.relay_rows}{' '}
          encrypted pre-alert row(s) and {erased.erased.salts} digest salt(s) deleted. Ledger digests are now unlinkable.
        </p>
      )}
      {(erase.isError || dispatchNearest.isError) && (
        <p role="alert" className="mb-3 rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-xs text-critical">
          {((erase.error ?? dispatchNearest.error) as Error).message}
        </p>
      )}

      {cases.isPending ? (
        <div className="space-y-2" aria-busy>
          {[0, 1].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-card bg-surface" />
          ))}
        </div>
      ) : cases.isError ? (
        <EmptyState
          icon="⚠"
          title="Cases unavailable"
          hint={
            cases.error instanceof ApiError && cases.error.status === 0
              ? 'Backend not reachable. Start it on :8000; the list reloads automatically when it is back.'
              : (cases.error as Error).message
          }
          action={
            <Button size="sm" variant="secondary" onClick={() => cases.refetch()}>
              Retry
            </Button>
          }
        />
      ) : list.length === 0 ? (
        <EmptyState icon="☰" title="No cases" hint="Cases created from calls appear here and update live." />
      ) : (
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="border-y border-line bg-surface text-left">
                {['Case', 'Status', 'Location', 'Unit', 'Target', 'RACE', 'LKW', ''].map((h) => (
                  <th key={h} className="eyebrow px-4 py-2 font-normal text-ink-muted">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const target = c.target_hospital_id ?? c.decision?.recommended_hospital_id ?? null
                const nearestUnit = unitsByDistance(units.data, c.location)[0]
                const confirming = confirmId === c.id
                return (
                  <tr
                    key={c.id}
                    className={cx(
                      'border-b border-line align-middle',
                      c.id === currentCaseId && 'bg-primary-tint/50',
                      c.status === 'closed' && 'text-ink-muted',
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-mono text-[13px] font-semibold text-ink">{c.id}</div>
                      <div className="num text-[11px] text-ink-muted" title={c.timestamps.call}>
                        {fmtTime(c.timestamps.call)} · {fmtRelative(c.timestamps.call, now)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Chip tone={STATUS_TONE[c.status]} dot>
                        {fmtStatus(c.status)}
                      </Chip>
                    </td>
                    <td className="max-w-56 px-4 py-2.5">
                      <div className="truncate" title={c.location.text ?? c.address_text ?? undefined}>
                        {c.location.text ?? c.address_text ?? <span className="num text-xs">{fmtLatLng(c.location)}</span>}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[13px]">{c.unit_id ?? '–'}</td>
                    <td className="max-w-52 px-4 py-2.5">
                      <div className="truncate" title={target ? (hmap[target]?.name ?? target) : undefined}>
                        {target ? (hmap[target]?.name ?? target) : '–'}
                      </div>
                      {c.decision && (
                        <div className="font-mono text-[11px] text-ink-muted">
                          {c.decision.recommended === 'mothership' ? 'Mothership' : 'Drip-and-ship'}
                          {c.decision.lvo_suspected ? ' · LVO' : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {c.race_score == null ? (
                        <span className="text-ink-muted">–</span>
                      ) : (
                        <span className={cx('num font-semibold', c.race_score >= 5 ? 'text-critical' : 'text-ink')}>
                          {c.race_score}
                        </span>
                      )}
                    </td>
                    <td className="num px-4 py-2.5 text-xs">{c.lkw_iso ? fmtRelative(c.lkw_iso, now) : '–'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-end gap-1.5">
                        {c.status === 'new' && nearestUnit && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={dispatchNearest.isPending && dispatchNearest.variables?.id === c.id}
                            onClick={() => dispatchNearest.mutate({ id: c.id, unitId: nearestUnit.id })}
                            title={`Dispatch the nearest unit (${nearestUnit.id})`}
                          >
                            Dispatch {nearestUnit.id}
                          </Button>
                        )}
                        {confirming ? (
                          <>
                            <Button
                              size="sm"
                              variant="critical"
                              loading={erase.isPending && erase.variables === c.id}
                              onClick={() => erase.mutate(c.id)}
                            >
                              Confirm erase
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="danger-outline"
                            onClick={() => setConfirmId(c.id)}
                            title="GDPR erasure: deletes the case, its encrypted pre-alerts and digest salts"
                          >
                            Erase
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
