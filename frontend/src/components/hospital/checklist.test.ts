import { describe, expect, it } from 'vitest'
import type { Hospital, PrealertPayload, RelayRecord } from '../../api/types'
import { headline, lkwMinutesAt, LYSIS_WINDOW_MIN, prepChecklist } from './checklist'
import { recordKey, sortRecords } from './records'

const NOW = Date.UTC(2026, 11, 4, 10, 0, 0)
const iso = (minFromNow: number) => new Date(NOW + minFromNow * 60_000).toISOString()

const payload = (p: Partial<PrealertPayload> = {}): PrealertPayload => ({
  case_id: 'TIB-ABC234',
  race: 7,
  lvo_suspected: true,
  last_known_well: iso(-60),
  anticoagulants: false,
  age_band: '70-79',
  eta_iso: iso(30),
  strategy: 'mothership',
  unit_id: 'RTW-SAW-1',
  ...p,
})

const hospital = (thrombectomy: boolean): Hospital => ({
  id: thrombectomy ? 'LG' : 'UEL',
  name: 'Test',
  city: 'Test',
  state: 'NI',
  lat: 53,
  lng: 10.5,
  stroke_unit: true,
  thrombectomy,
  level: 'test',
  verified: false,
  source: null,
})

const byKey = (items: ReturnType<typeof prepChecklist>) => Object.fromEntries(items.map((i) => [i.key, i]))

describe('lkwMinutesAt', () => {
  it('measures LKW to the ETA', () => {
    expect(lkwMinutesAt(payload(), NOW)).toBeCloseTo(90)
  })
  it('uses now when the ETA is missing or already past', () => {
    expect(lkwMinutesAt(payload({ eta_iso: null }), NOW)).toBeCloseTo(60)
    expect(lkwMinutesAt(payload({ eta_iso: iso(-5) }), NOW)).toBeCloseTo(60)
  })
  it('is null without a usable LKW', () => {
    expect(lkwMinutesAt(payload({ last_known_well: null }), NOW)).toBeNull()
    expect(lkwMinutesAt(payload({ last_known_well: 'unknown' }), NOW)).toBeNull()
  })
})

describe('prepChecklist', () => {
  it('suspected LVO at a thrombectomy center: CTA, neuro-IR, angio, lysis', () => {
    const items = byKey(prepChecklist(payload(), hospital(true), NOW))
    expect(Object.keys(items)).toEqual(['ct', 'neuro_ir', 'angio', 'lysis'])
    expect(items.ct.label).toBe('CT + CT angiography ready')
    expect(items.neuro_ir.recommended).toBe(true)
    expect(items.angio.recommended).toBe(true)
    expect(items.lysis.recommended).toBe(true)
    expect(items.lysis.why).toBe(`About ${LYSIS_WINDOW_MIN - 90} min of the 4.5 h window left at arrival`)
    expect(items.lysis.caution).toBe(false)
  })

  it('stroke unit without thrombectomy prepares the transfer instead of the angio suite', () => {
    const items = byKey(prepChecklist(payload(), hospital(false), NOW))
    expect(Object.keys(items)).toEqual(['ct', 'transfer', 'lysis'])
    expect(items.transfer.recommended).toBe(true)
  })

  it('no LVO signs: plain CT, interventional team on standby only', () => {
    const items = byKey(prepChecklist(payload({ race: 3, lvo_suspected: false }), hospital(true), NOW))
    expect(items.ct.label).toBe('CT ready')
    expect(items.neuro_ir.recommended).toBe(false)
    expect(items.neuro_ir.why).toBe('RACE 3 < 5: standby only')
    expect(items.angio.recommended).toBe(false)
    const transfer = byKey(prepChecklist(payload({ race: null, lvo_suspected: false }), hospital(false), NOW)).transfer
    expect(transfer.recommended).toBe(false)
    expect(transfer.why).toBe('RACE not assessed < 5: transfer on demand only')
  })

  it('lysis: outside the 4.5 h window at arrival', () => {
    const lysis = byKey(prepChecklist(payload({ last_known_well: iso(-260) }), hospital(true), NOW)).lysis
    expect(lysis.recommended).toBe(false)
    expect(lysis.why).toBe('LKW 290 min before arrival: outside the 4.5 h window')
  })

  it('lysis: anticoagulants -> caution, unknown -> ask', () => {
    const anti = byKey(prepChecklist(payload({ anticoagulants: true }), hospital(true), NOW)).lysis
    expect(anti.recommended).toBe(false)
    expect(anti.caution).toBe(true)
    const unknown = byKey(prepChecklist(payload({ anticoagulants: null }), hospital(true), NOW)).lysis
    expect(unknown.recommended).toBe(true)
    expect(unknown.caution).toBe(true)
    expect(unknown.why).toContain('anticoagulants unknown: ask')
  })

  it('lysis: unknown LKW -> decide after imaging', () => {
    const lysis = byKey(prepChecklist(payload({ last_known_well: null }), hospital(true), NOW)).lysis
    expect(lysis.recommended).toBe(false)
    expect(lysis.caution).toBe(true)
    expect(lysis.why).toContain('wake-up')
  })
})

describe('headline', () => {
  it('summarises the case for the receiving team', () => {
    expect(headline(payload({ lvo_suspected: false }), hospital(true))).toMatch(/^No LVO signs/)
    expect(headline(payload(), hospital(false))).toMatch(/transfer for thrombectomy/)
    expect(headline(payload(), hospital(true))).toMatch(/angio suite on standby/)
    expect(headline(payload(), undefined)).toMatch(/angio suite on standby/)
  })
})

describe('sortRecords', () => {
  const rec = (target: string, created: string, ct: string): RelayRecord => ({
    case_id: `TIB-${ct}`,
    target_hospital_id: target,
    ciphertext_b64: ct,
    created_at: created,
    expires_at: created,
    digest: null,
  })
  it('puts own alerts first, then newest first', () => {
    const records = [
      rec('UEL', '2026-12-04T10:05:00Z', 'a'),
      rec('LG', '2026-12-04T10:00:00Z', 'b'),
      rec('UEL', '2026-12-04T10:10:00Z', 'c'),
      rec('LG', '2026-12-04T10:03:00Z', 'd'),
    ]
    expect(sortRecords(records, 'LG').map(recordKey)).toEqual(['d', 'b', 'c', 'a'])
    expect(records.map(recordKey)).toEqual(['a', 'b', 'c', 'd'])
  })
})
