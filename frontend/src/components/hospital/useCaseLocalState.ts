// Per-tab working state of the stroke team for each pre-alerted case: status timestamps, checklist ticks and the
// ledger digests this browser can attribute to the case. No clinical content is stored here, only ids, times,
// booleans and public digests, kept in sessionStorage (gone when the tab closes) and forgotten on erasure.

import { useCallback, useEffect, useState } from 'react'
import type { StatusEvent } from '../../api/types'
import type { LedgerEvent } from '../../api/client'

export type ChecklistKey = 'ct' | 'neuro_ir' | 'angio' | 'lysis' | 'transfer'

export interface KnownDigest {
  event: LedgerEvent
  digest: string
}

export interface CaseLocalState {
  status: Partial<Record<StatusEvent, string>>
  checklist: Partial<Record<ChecklistKey, boolean>>
  digests: KnownDigest[]
}

type Store = Record<string, CaseLocalState>

const EMPTY_CASE: CaseLocalState = { status: {}, checklist: {}, digests: [] }
const storageKey = (hospitalId: string) => `tib.hospital.${hospitalId}.cases`

function read(hospitalId: string): Store {
  try {
    const raw = sessionStorage.getItem(storageKey(hospitalId))
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return parsed && typeof parsed === 'object' ? (parsed as Store) : {}
  } catch {
    return {}
  }
}

export interface CaseLocalApi {
  get: (caseId: string) => CaseLocalState
  setStatus: (caseId: string, event: StatusEvent, at: string) => void
  toggleCheck: (caseId: string, key: ChecklistKey) => void
  addDigest: (caseId: string, d: KnownDigest) => void
  forget: (caseId: string) => void
}

export function useCaseLocalState(hospitalId: string): CaseLocalApi {
  const [state, setState] = useState<{ hospitalId: string; store: Store }>(() => ({
    hospitalId,
    store: read(hospitalId),
  }))
  const store = state.hospitalId === hospitalId ? state.store : read(hospitalId)

  useEffect(() => {
    if (state.hospitalId !== hospitalId) return
    try {
      if (Object.keys(state.store).length) sessionStorage.setItem(storageKey(hospitalId), JSON.stringify(state.store))
      else sessionStorage.removeItem(storageKey(hospitalId))
    } catch {
      // storage full / disabled: the page still works for this render cycle
    }
  }, [state, hospitalId])

  const update = useCallback(
    (caseId: string, fn: (c: CaseLocalState) => CaseLocalState | null) => {
      setState((prev) => {
        const base = prev.hospitalId === hospitalId ? prev.store : read(hospitalId)
        const next = { ...base }
        const updated = fn(base[caseId] ?? EMPTY_CASE)
        if (updated) next[caseId] = updated
        else delete next[caseId]
        return { hospitalId, store: next }
      })
    },
    [hospitalId],
  )

  return {
    get: useCallback((caseId: string) => store[caseId] ?? EMPTY_CASE, [store]),
    setStatus: useCallback(
      (caseId, event, at) => update(caseId, (c) => ({ ...c, status: { ...c.status, [event]: at } })),
      [update],
    ),
    toggleCheck: useCallback(
      (caseId, key) => update(caseId, (c) => ({ ...c, checklist: { ...c.checklist, [key]: !c.checklist[key] } })),
      [update],
    ),
    addDigest: useCallback(
      (caseId, d) =>
        update(caseId, (c) => (c.digests.some((x) => x.digest === d.digest) ? c : { ...c, digests: [...c.digests, d] })),
      [update],
    ),
    forget: useCallback((caseId) => update(caseId, () => null), [update]),
  }
}
