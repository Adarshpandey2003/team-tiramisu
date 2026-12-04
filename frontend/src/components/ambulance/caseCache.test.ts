import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { queryKeys } from '../../api/client'
import type { Case, CaseStatus } from '../../api/types'
import { asCase, isActiveCase, newestFirst, removeCase, STATUS_ORDER, statusRank, upsertCase } from './caseCache'

function makeCase(id: string, extra: Partial<Case> = {}, stamps: Partial<Case['timestamps']> = {}): Case {
  return {
    id,
    status: 'dispatched',
    location: { lat: 52.85, lng: 11.15, text: 'Salzwedel' },
    address_text: 'Synthetic street 1, Salzwedel',
    callback_number: '+49 000 0000',
    extraction: null,
    lkw_iso: null,
    anticoagulants: null,
    age: null,
    race_items: null,
    race_score: null,
    unit_id: 'RTW-SAW-1',
    decision: null,
    target_hospital_id: null,
    prealert_hospital_id: null,
    timestamps: {
      call: '2026-12-04T10:00:00Z',
      dispatched: null,
      on_scene: null,
      prealert: null,
      arrived: null,
      needle: null,
      groin: null,
      ...stamps,
    },
    ...extra,
  }
}

describe('status helpers', () => {
  it('ranks statuses along the chain', () => {
    expect(STATUS_ORDER[0]).toBe('new')
    expect(statusRank('new')).toBeLessThan(statusRank('dispatched'))
    expect(statusRank('transporting')).toBeLessThan(statusRank('arrived'))
    expect(statusRank('closed')).toBe(STATUS_ORDER.length - 1)
  })
  it('keeps arrived cases active for the handover', () => {
    const active = (status: CaseStatus) => isActiveCase(makeCase('X', { status }))
    expect(active('dispatched')).toBe(true)
    expect(active('transporting')).toBe(true)
    expect(active('arrived')).toBe(true)
    expect(active('treated')).toBe(false)
    expect(active('closed')).toBe(false)
  })
})

describe('newestFirst', () => {
  it('sorts by dispatch time, falling back to call time', () => {
    const a = makeCase('A', {}, { call: '2026-12-04T09:00:00Z', dispatched: '2026-12-04T10:30:00Z' })
    const b = makeCase('B', {}, { call: '2026-12-04T10:00:00Z' })
    const c = makeCase('C', {}, { call: '2026-12-04T10:10:00Z', dispatched: '2026-12-04T10:11:00Z' })
    expect([b, c, a].sort(newestFirst).map((x) => x.id)).toEqual(['A', 'C', 'B'])
  })
  it('puts unparseable times last', () => {
    const bad = makeCase('BAD', {}, { call: 'garbage' })
    const ok = makeCase('OK')
    expect([bad, ok].sort(newestFirst).map((x) => x.id)).toEqual(['OK', 'BAD'])
  })
})

describe('asCase', () => {
  it('accepts a case-shaped object', () => {
    const c = makeCase('TIB-ABC234')
    expect(asCase(c)).toBe(c)
  })
  it('rejects anything else', () => {
    expect(asCase(null)).toBeNull()
    expect(asCase('TIB-ABC234')).toBeNull()
    expect(asCase({ id: 'x' })).toBeNull()
    expect(asCase({ id: 'x', status: 'new', location: { lat: 1, lng: 2 } })).toBeNull()
    expect(asCase({ id: 1, status: 'new', location: {}, timestamps: {} })).toBeNull()
  })
})

describe('react-query cache helpers', () => {
  it('upsertCase sets the single-case cache and leaves an unloaded list alone', () => {
    const qc = new QueryClient()
    const c = makeCase('A')
    upsertCase(qc, c)
    expect(qc.getQueryData(queryKeys.case('A'))).toBe(c)
    expect(qc.getQueryData(queryKeys.cases)).toBeUndefined()
  })

  it('upsertCase appends new cases and replaces existing ones', () => {
    const qc = new QueryClient()
    const a = makeCase('A')
    const b = makeCase('B')
    qc.setQueryData<Case[]>(queryKeys.cases, [a])

    upsertCase(qc, b)
    expect(qc.getQueryData<Case[]>(queryKeys.cases)?.map((x) => x.id)).toEqual(['A', 'B'])

    const a2 = { ...a, status: 'on_scene' as const }
    upsertCase(qc, a2)
    expect(qc.getQueryData<Case[]>(queryKeys.cases)).toEqual([a2, b])
    expect(qc.getQueryData(queryKeys.case('A'))).toBe(a2)
  })

  it('removeCase drops the case from both caches', () => {
    const qc = new QueryClient()
    const a = makeCase('A')
    const b = makeCase('B')
    qc.setQueryData<Case[]>(queryKeys.cases, [a, b])
    qc.setQueryData(queryKeys.case('A'), a)
    qc.setQueryData(queryKeys.case('B'), b)

    removeCase(qc, 'A')
    expect(qc.getQueryData(queryKeys.case('A'))).toBeUndefined()
    expect(qc.getQueryData(queryKeys.case('B'))).toBe(b) // exact match only
    expect(qc.getQueryData<Case[]>(queryKeys.cases)).toEqual([b])
  })
})
