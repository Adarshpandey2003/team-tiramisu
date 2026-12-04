import { describe, expect, it } from 'vitest'
import type { GeoCandidate } from '../../api/types'
import {
  chooseCandidate,
  geocodeQueryFor,
  incidentReducer,
  initialIncidentState,
  isManual,
  isSameCandidate,
  normaliseQuery,
  selectIncident,
  shouldReplaceAuto,
  type IncidentAction,
  type IncidentState,
} from './incidentLocation'

const cand = (label: string, lat: number, lng: number, precision: GeoCandidate['precision'] = 'exact'): GeoCandidate => ({
  label,
  lat,
  lng,
  precision,
  source: 'photon',
  score: 0.9,
})

const breiterWeg = cand('Breiter Weg 5, 39104 Magdeburg', 52.127, 11.636)
const katharinen = cand('Katharinenstraße, Magdeburg', 52.13, 11.63, 'street')
const magdeburgTown = cand('Magdeburg', 52.12, 11.63, 'town')
const script = { lat: 52.8545, lng: 11.1596, text: 'Altperverstraße 14, Salzwedel' }

const run = (...actions: IncidentAction[]): IncidentState => actions.reduce(incidentReducer, initialIncidentState)

describe('incidentReducer: auto vs manual', () => {
  it('pins the geocoded candidate automatically and follows later geocodes', () => {
    let s = run({ type: 'geocoded', candidate: katharinen })
    expect(selectIncident(s)).toMatchObject({ lat: 52.13, lng: 11.63, text: katharinen.label, source: 'geocode', precision: 'street' })
    expect(isManual(s)).toBe(false)
    s = incidentReducer(s, { type: 'geocoded', candidate: breiterWeg })
    expect(selectIncident(s)?.text).toBe(breiterWeg.label)
  })

  it('keeps the last good pin when a later lookup has no match', () => {
    const s1 = run({ type: 'geocoded', candidate: breiterWeg })
    const s2 = incidentReducer(s1, { type: 'geocoded', candidate: null })
    expect(s2).toBe(s1)
  })

  it('returns the same state for an identical geocode (no needless re-render / re-route)', () => {
    const s1 = run({ type: 'geocoded', candidate: breiterWeg })
    expect(incidentReducer(s1, { type: 'geocoded', candidate: { ...breiterWeg } })).toBe(s1)
  })

  it('map click overrides, keeps the label and stops auto updates', () => {
    let s = run({ type: 'geocoded', candidate: breiterWeg }, { type: 'map', lat: 52.2, lng: 11.7 })
    expect(selectIncident(s)).toMatchObject({ lat: 52.2, lng: 11.7, text: breiterWeg.label, source: 'map' })
    expect(isManual(s)).toBe(true)
    s = incidentReducer(s, { type: 'geocoded', candidate: katharinen })
    expect(selectIncident(s)).toMatchObject({ lat: 52.2, source: 'map' }) // still the manual pin
    // ...but auto kept tracking, so re-enabling jumps to the latest geocode
    s = incidentReducer(s, { type: 'enableAuto' })
    expect(isManual(s)).toBe(false)
    expect(selectIncident(s)?.text).toBe(katharinen.label)
  })

  it('picking another candidate or searching is manual', () => {
    let s = run({ type: 'geocoded', candidate: breiterWeg }, { type: 'pick', candidate: katharinen })
    expect(selectIncident(s)).toMatchObject({ text: katharinen.label, source: 'pick', precision: 'street' })
    expect(isManual(s)).toBe(true)
    s = incidentReducer(s, { type: 'pick', candidate: magdeburgTown, source: 'search' })
    expect(selectIncident(s)).toMatchObject({ source: 'search', precision: 'town' })
    s = incidentReducer(s, { type: 'geocoded', candidate: breiterWeg })
    expect(selectIncident(s)?.source).toBe('search')
  })

  it('map click without any pin has no label', () => {
    expect(selectIncident(run({ type: 'map', lat: 52, lng: 11 }))).toEqual({ lat: 52, lng: 11, text: null, source: 'map' })
  })

  it('enableAuto without a manual pin is a no-op', () => {
    const s = run({ type: 'geocoded', candidate: breiterWeg })
    expect(incidentReducer(s, { type: 'enableAuto' })).toBe(s)
  })

  it('reset clears both slots', () => {
    const s = run({ type: 'geocoded', candidate: breiterWeg }, { type: 'map', lat: 52, lng: 11 }, { type: 'reset' })
    expect(selectIncident(s)).toBeNull()
    expect(isManual(s)).toBe(false)
  })
})

describe('scripted replay precedence', () => {
  it('script location is a provisional auto pin that clears any manual pin', () => {
    const s = run({ type: 'map', lat: 51, lng: 12 }, { type: 'script', location: script })
    expect(selectIncident(s)).toEqual({ ...script, source: 'script' })
    expect(isManual(s)).toBe(false)
  })

  it('a street/house-level geocode replaces the script pin, a town-only one does not', () => {
    const s1 = run({ type: 'script', location: script })
    expect(incidentReducer(s1, { type: 'geocoded', candidate: magdeburgTown })).toBe(s1)
    const s2 = incidentReducer(s1, { type: 'geocoded', candidate: katharinen })
    expect(selectIncident(s2)?.source).toBe('geocode')
  })

  it('shouldReplaceAuto', () => {
    expect(shouldReplaceAuto(null, magdeburgTown)).toBe(true)
    expect(shouldReplaceAuto({ ...script, source: 'script' }, magdeburgTown)).toBe(false)
    expect(shouldReplaceAuto({ ...script, source: 'script' }, breiterWeg)).toBe(true)
    expect(shouldReplaceAuto({ lat: 52, lng: 11, source: 'geocode', precision: 'exact' }, magdeburgTown)).toBe(true)
  })
})

describe('query + candidate helpers', () => {
  it('normaliseQuery trims, collapses whitespace and drops too-short text', () => {
    expect(normaliseQuery('  Breiter   Weg 5,\n Magdeburg ')).toBe('Breiter Weg 5, Magdeburg')
    expect(normaliseQuery('ab')).toBeNull()
    expect(normaliseQuery(null)).toBeNull()
  })

  it('geocodeQueryFor prefers the corrected query over the heard text', () => {
    expect(geocodeQueryFor({ location_query: 'Katharinenstraße, Magdeburg', location_text: 'am Katharina Magdeburg' })).toBe(
      'Katharinenstraße, Magdeburg',
    )
    expect(geocodeQueryFor({ location_query: '  ', location_text: 'am Katharina Magdeburg' })).toBe('am Katharina Magdeburg')
    expect(geocodeQueryFor({ location_text: 'Salzwedel' })).toBe('Salzwedel')
    expect(geocodeQueryFor({ location_query: null, location_text: null })).toBeNull()
    expect(geocodeQueryFor(null)).toBeNull()
  })

  it('chooseCandidate keeps backend order, skips broken coords and prefers the service region', () => {
    expect(chooseCandidate([breiterWeg, katharinen])).toBe(breiterWeg)
    expect(chooseCandidate([])).toBeNull()
    expect(chooseCandidate(undefined)).toBeNull()
    const broken = { ...breiterWeg, lat: Number.NaN }
    expect(chooseCandidate([broken, katharinen])).toBe(katharinen)
    const munich = cand('Breiter Weg, München', 48.14, 11.58)
    expect(chooseCandidate([munich, katharinen])).toBe(katharinen)
    expect(chooseCandidate([munich])).toBe(munich) // nothing in region: still better than no pin
  })

  it('isSameCandidate compares position and label', () => {
    const pin = selectIncident(run({ type: 'geocoded', candidate: breiterWeg }))
    expect(isSameCandidate(breiterWeg, pin)).toBe(true)
    expect(isSameCandidate(katharinen, pin)).toBe(false)
    expect(isSameCandidate(breiterWeg, null)).toBe(false)
  })
})
