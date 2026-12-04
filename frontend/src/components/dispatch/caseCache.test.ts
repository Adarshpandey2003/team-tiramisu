import { describe, expect, it } from 'vitest'
import type { Unit } from '../../api/client'
import type { Case } from '../../api/types'
import { removeCase, sortCases, unitsByDistance, upsertCase } from './caseCache'

const units: Unit[] = [
  { id: 'RTW-MD-1', name: 'Magdeburg', base_lat: 52.127, base_lng: 11.629 },
  { id: 'RTW-SAW-1', name: 'Salzwedel', base_lat: 52.853, base_lng: 11.154 },
  { id: 'RTW-HAL-1', name: 'Halle', base_lat: 51.483, base_lng: 11.97 },
]

function makeCase(id: string, call: string, extra: Partial<Case> = {}): Case {
  return {
    id,
    status: 'new',
    location: { lat: 52.85, lng: 11.15, text: null },
    address_text: null,
    callback_number: null,
    extraction: null,
    lkw_iso: null,
    anticoagulants: null,
    age: null,
    race_items: null,
    race_score: null,
    unit_id: null,
    decision: null,
    target_hospital_id: null,
    prealert_hospital_id: null,
    timestamps: { call, dispatched: null, on_scene: null, prealert: null, arrived: null, needle: null, groin: null },
    ...extra,
  }
}

describe('unitsByDistance', () => {
  it('sorts nearest first from the incident', () => {
    const out = unitsByDistance(units, { lat: 52.85, lng: 11.15 })
    expect(out.map((u) => u.id)).toEqual(['RTW-SAW-1', 'RTW-MD-1', 'RTW-HAL-1'])
    expect(out[0].km).toBeLessThan(1)
    expect(out[0].name).toBe('Salzwedel')
  })
  it('keeps the order and has no distance without a location', () => {
    const out = unitsByDistance(units, null)
    expect(out.map((u) => u.id)).toEqual(units.map((u) => u.id))
    expect(out.every((u) => u.km === null)).toBe(true)
  })
  it('handles a missing unit list', () => {
    expect(unitsByDistance(undefined, { lat: 52, lng: 11 })).toEqual([])
  })
})

describe('case list cache', () => {
  const a = makeCase('TIB-AAAAAA', '2026-12-04T10:00:00Z')
  const b = makeCase('TIB-BBBBBB', '2026-12-04T10:05:00Z')
  const c = makeCase('TIB-CCCCCC', '2026-12-04T10:02:00Z')

  it('sortCases puts the newest call first without mutating', () => {
    const list = [a, b, c]
    expect(sortCases(list).map((x) => x.id)).toEqual([b.id, c.id, a.id])
    expect(list.map((x) => x.id)).toEqual([a.id, b.id, c.id])
  })

  it('upsertCase leaves an unloaded list alone', () => {
    expect(upsertCase(undefined, a)).toBeUndefined()
  })

  it('upsertCase inserts new cases in order', () => {
    expect(upsertCase([b, a], c)?.map((x) => x.id)).toEqual([b.id, c.id, a.id])
  })

  it('upsertCase replaces an existing case in place', () => {
    const list = [b, a]
    const updated = { ...a, status: 'dispatched' as const, unit_id: 'RTW-SAW-1' }
    const out = upsertCase(list, updated)
    expect(out).toEqual([b, updated])
    expect(out).not.toBe(list)
    expect(list[1]).toBe(a)
  })

  it('removeCase drops by id', () => {
    expect(removeCase([a, b], a.id)).toEqual([b])
    expect(removeCase([a, b], 'nope')).toEqual([a, b])
    expect(removeCase(undefined, a.id)).toBeUndefined()
  })
})
