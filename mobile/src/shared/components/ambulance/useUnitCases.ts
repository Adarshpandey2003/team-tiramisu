// GENERATED COPY of team-tiramisu/frontend/src/components/ambulance/useUnitCases.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { listCases, queryKeys } from '../../api/client'
import type { Case, WsEvent } from '../../api/types'
import { useSocket, type SocketInfo } from '../../hooks/useSocket'
import { asCase, isActiveCase, newestFirst, removeCase, upsertCase } from './caseCache'

export interface UnitCases {
  /** Active cases assigned to this unit, newest first. */
  cases: Case[]
  isPending: boolean
  error: Error | null
  refetch: () => void
  socket: SocketInfo
  /** Case ids that were erased (GDPR) or re-dispatched to another unit while this page was open. */
  gone: { id: string; reason: 'erased' | 'reassigned' }[]
  dismissGone: (id: string) => void
}

/**
 * Cases for one ambulance unit: initial load via GET /api/cases (filtered by unit_id),
 * live updates via the `ambulance/{unitId}` WebSocket room (only that unit's cases are pushed).
 */
export function useUnitCases(unitId: string): UnitCases {
  const qc = useQueryClient()
  const [gone, setGone] = useState<UnitCases['gone']>([])

  // Server-side filter: other crews' addresses and callback numbers never reach this page.
  const query = useQuery({
    queryKey: queryKeys.unitCases(unitId),
    queryFn: ({ signal }) => listCases({ unit_id: unitId }, signal),
    enabled: !!unitId,
    refetchInterval: 30_000, // safety net in case a socket event is missed
  })

  const onEvent = useCallback(
    (e: WsEvent) => {
      if (e.type === 'hello') {
        // events sent while we were offline are not replayed -> refetch
        qc.invalidateQueries({ queryKey: queryKeys.unitCases(unitId) })
        return
      }
      if (e.type === 'case.deleted') {
        if (e.case_id) {
          const id = e.case_id
          removeCase(qc, id)
          setGone((g) => (g.some((x) => x.id === id) ? g : [...g, { id, reason: 'erased' }]))
        }
        return
      }
      const c = asCase(e.data.case)
      if (!c) return
      upsertCase(qc, c)
      if (c.unit_id !== unitId) {
        // re-dispatch: the server also tells the previous unit, with the new unit_id
        setGone((g) => (g.some((x) => x.id === c.id) ? g : [...g, { id: c.id, reason: 'reassigned' }]))
      } else {
        setGone((g) => (g.some((x) => x.id === c.id) ? g.filter((x) => x.id !== c.id) : g))
      }
    },
    [qc, unitId],
  )

  const socket = useSocket('ambulance', unitId || null, onEvent)

  const cases = useMemo(
    () => (query.data ?? []).filter((c) => c.unit_id === unitId && isActiveCase(c)).sort(newestFirst),
    [query.data, unitId],
  )

  const dismissGone = useCallback((id: string) => setGone((g) => g.filter((x) => x.id !== id)), [])
  const refetch = useCallback(() => void query.refetch(), [query])

  return {
    cases,
    isPending: query.isPending,
    error: query.error,
    refetch,
    socket,
    gone,
    dismissGone,
  }
}
