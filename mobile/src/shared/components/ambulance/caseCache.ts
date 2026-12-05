// GENERATED COPY of team-tiramisu/frontend/src/components/ambulance/caseCache.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
// Helpers to keep the shared react-query case cache (queryKeys.cases list + queryKeys.case(id)) consistent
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

const upsert = (c: Case) => (prev: Case[] | undefined) => {
  if (!prev) return prev // list not loaded yet: the next fetch brings it
  const i = prev.findIndex((p) => p.id === c.id)
  if (i === -1) return [...prev, c]
  const next = prev.slice()
  next[i] = c
  return next
}

/** Prefix of every per-unit list (queryKeys.unitCases). */
const UNIT_LISTS = ['cases', 'unit'] as const

/** Insert or replace a case in the list caches (all cases + per-unit lists) and the single-case cache. */
export function upsertCase(qc: QueryClient, c: Case): void {
  qc.setQueryData(queryKeys.case(c.id), c)
  qc.setQueryData<Case[]>(queryKeys.cases, upsert(c))
  qc.setQueriesData<Case[]>({ queryKey: UNIT_LISTS }, upsert(c))
}

/** Remove an erased case everywhere. */
export function removeCase(qc: QueryClient, caseId: string): void {
  qc.removeQueries({ queryKey: queryKeys.case(caseId), exact: true })
  qc.setQueryData<Case[]>(queryKeys.cases, (prev) => prev?.filter((p) => p.id !== caseId))
  qc.setQueriesData<Case[]>({ queryKey: UNIT_LISTS }, (prev) => prev?.filter((p) => p.id !== caseId))
}
