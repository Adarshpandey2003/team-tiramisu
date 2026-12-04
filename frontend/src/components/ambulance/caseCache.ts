// Helpers to keep the react-query case caches (queryKeys.cases, queryKeys.unitCases(unit), queryKeys.case(id)) consistent
// when a case arrives over the WebSocket or comes back from a mutation.
import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../api/client'
import type { Case, CaseStatus } from '../../api/types'
import { toMs } from '../../lib/format'

export const STATUS_ORDER: CaseStatus[] = ['new', 'dispatched', 'on_scene', 'transporting', 'arrived', 'treated', 'closed']

export const statusRank = (s: CaseStatus): number => STATUS_ORDER.indexOf(s)

/** Cases the crew still works on (arrived stays visible for the handover). */
export const isActiveCase = (c: Case): boolean => c.status !== 'treated' && c.status !== 'closed'

/** Newest assignment first (dispatch time, falling back to call time). */
export function newestFirst(a: Case, b: Case): number {
  const ta = toMs(a.timestamps.dispatched ?? a.timestamps.call)
  const tb = toMs(b.timestamps.dispatched ?? b.timestamps.call)
  return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
}

/** Minimal runtime check for `data.case` coming off the socket. */
export function asCase(v: unknown): Case | null {
  if (!v || typeof v !== 'object') return null
  const c = v as Partial<Case>
  return typeof c.id === 'string' && typeof c.status === 'string' && !!c.location && !!c.timestamps ? (c as Case) : null
}

/** Prefix of every per-unit list (`queryKeys.unitCases(unitId)` = ['cases', 'unit', unitId]). */
const UNIT_LISTS = ['cases', 'unit'] as const

function upsertInto(list: Case[], c: Case): Case[] {
  const i = list.findIndex((p) => p.id === c.id)
  if (i === -1) return [...list, c]
  const next = list.slice()
  next[i] = c
  return next
}

/**
 * Insert or replace a case in the list caches and the single-case cache. A unit's list only ever holds that
 * unit's cases: a case now assigned elsewhere is dropped from it.
 */
export function upsertCase(qc: QueryClient, c: Case): void {
  qc.setQueryData(queryKeys.case(c.id), c)
  qc.setQueryData<Case[]>(queryKeys.cases, (prev) => (prev ? upsertInto(prev, c) : prev)) // unloaded: next fetch brings it
  for (const q of qc.getQueryCache().findAll({ queryKey: UNIT_LISTS })) {
    const unitId = q.queryKey[2]
    qc.setQueryData<Case[]>(q.queryKey, (prev) =>
      !prev ? prev : c.unit_id === unitId ? upsertInto(prev, c) : prev.filter((p) => p.id !== c.id),
    )
  }
}

/** Remove a case everywhere (erased, or reassigned away from this unit). */
export function removeCase(qc: QueryClient, caseId: string): void {
  qc.removeQueries({ queryKey: queryKeys.case(caseId), exact: true })
  qc.setQueryData<Case[]>(queryKeys.cases, (prev) => prev?.filter((p) => p.id !== caseId))
  qc.setQueriesData<Case[]>({ queryKey: UNIT_LISTS }, (prev) => prev?.filter((p) => p.id !== caseId))
}
