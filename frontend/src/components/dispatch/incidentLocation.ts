// Pure state for "where is the incident" on the Dispatch page (no React, unit-tested).
//
// Two slots, the effective pin is `manual ?? auto`:
// - auto:   follows the call. Set by a scripted replay (provisional) and then by every geocoded
//           `location_query` from the LLM extraction. Keeps updating in the background even while a manual
//           pin is active, so "re-enable auto" jumps straight to the latest geocoded address.
// - manual: the call taker decided (map click, picked another candidate, typed a correction and searched).
//           Never overwritten by the call; cleared by "re-enable auto" or a new call.
//
// Replay scripts: their fixed coordinates are only a provisional auto pin. A geocoded street- or house-level
// candidate from the transcript replaces it (that is the feature being demoed), a town-only candidate does not,
// because the script coordinate is a real address and a town centroid would be a downgrade.

import type { GeoCandidate, GeoPrecision, Location } from '../../api/types'
import { SAXONY_ANHALT_BOUNDS, inBounds } from '../../lib/geo'

export type IncidentSource = 'script' | 'geocode' | 'pick' | 'search' | 'map'

export type Incident = Location & {
  source: IncidentSource
  /** Geocoder precision of the candidate behind this pin (null for script / map pins). */
  precision?: GeoPrecision | null
}

export interface IncidentState {
  auto: Incident | null
  manual: Incident | null
}

export type IncidentAction =
  | { type: 'reset' }
  | { type: 'script'; location: Location }
  | { type: 'geocoded'; candidate: GeoCandidate | null }
  | { type: 'pick'; candidate: GeoCandidate; source?: 'pick' | 'search' }
  | { type: 'map'; lat: number; lng: number }
  | { type: 'enableAuto' }

export const initialIncidentState: IncidentState = { auto: null, manual: null }

export const MANUAL_SOURCES: readonly IncidentSource[] = ['pick', 'search', 'map']

export function fromCandidate(c: GeoCandidate, source: IncidentSource): Incident {
  return { lat: c.lat, lng: c.lng, text: c.label, source, precision: c.precision }
}

const samePin = (a: Incident | null, b: Incident | null): boolean =>
  !!a &&
  !!b &&
  a.lat === b.lat &&
  a.lng === b.lng &&
  (a.text ?? null) === (b.text ?? null) &&
  a.source === b.source &&
  (a.precision ?? null) === (b.precision ?? null)

/** May a geocoded candidate replace the current auto pin? (see header: script vs. town-only) */
export function shouldReplaceAuto(current: Incident | null, candidate: GeoCandidate): boolean {
  if (!current) return true
  if (current.source === 'script') return candidate.precision !== 'town'
  return true
}

export function incidentReducer(state: IncidentState, action: IncidentAction): IncidentState {
  switch (action.type) {
    case 'reset':
      return initialIncidentState
    case 'script':
      return {
        auto: { lat: action.location.lat, lng: action.location.lng, text: action.location.text ?? null, source: 'script' },
        manual: null,
      }
    case 'geocoded': {
      const c = action.candidate
      // No match keeps the last good pin: a later, worse transcript must not wipe a found address.
      if (!c || !shouldReplaceAuto(state.auto, c)) return state
      const next = fromCandidate(c, 'geocode')
      return samePin(state.auto, next) ? state : { ...state, auto: next }
    }
    case 'pick':
      return { ...state, manual: fromCandidate(action.candidate, action.source ?? 'pick') }
    case 'map': {
      // Fine-tuning the pin by hand keeps the address label it was moved from.
      const prev = state.manual ?? state.auto
      return { ...state, manual: { lat: action.lat, lng: action.lng, text: prev?.text ?? null, source: 'map' } }
    }
    case 'enableAuto':
      return state.manual ? { ...state, manual: null } : state
  }
}

export const selectIncident = (s: IncidentState): Incident | null => s.manual ?? s.auto
export const isManual = (s: IncidentState): boolean => s.manual !== null

/** Normalise a free-text address for the geocoder / cache key. Null if too short to be worth a request. */
export function normaliseQuery(q: string | null | undefined): string | null {
  const t = (q ?? '').replace(/\s+/g, ' ').trim()
  return t.length >= 3 ? t : null
}

/** What to geocode from the extraction: the LLM-corrected German address, else the text as heard. */
export function geocodeQueryFor(
  ex: { location_query?: string | null; location_text: string | null } | null | undefined,
): string | null {
  if (!ex) return null
  return normaliseQuery(ex.location_query) ?? normaliseQuery(ex.location_text)
}

const validCoords = (c: GeoCandidate) =>
  Number.isFinite(c.lat) && Number.isFinite(c.lng) && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180

/** Small margin around Saxony-Anhalt so border villages still count as "in region". */
const REGION: [[number, number], [number, number]] = [
  [SAXONY_ANHALT_BOUNDS[0][0] - 0.2, SAXONY_ANHALT_BOUNDS[0][1] - 0.3],
  [SAXONY_ANHALT_BOUNDS[1][0] + 0.2, SAXONY_ANHALT_BOUNDS[1][1] + 0.3],
]

export const inRegion = (c: Pick<GeoCandidate, 'lat' | 'lng'>): boolean => inBounds([c.lat, c.lng], REGION)

/**
 * Candidate to pin automatically. The backend sorts best first; we only skip broken coordinates and prefer the
 * first one inside the service region (a same-named street in another state is the classic geocoding trap).
 */
export function chooseCandidate(candidates: readonly GeoCandidate[] | null | undefined): GeoCandidate | null {
  const valid = (candidates ?? []).filter(validCoords)
  return valid.find(inRegion) ?? valid[0] ?? null
}

/** Is `c` the candidate currently pinned? */
export function isSameCandidate(c: GeoCandidate, pin: Location | null | undefined): boolean {
  return !!pin && pin.lat === c.lat && pin.lng === c.lng && (pin.text ?? null) === c.label
}

export const PRECISION_LABEL: Record<GeoPrecision, string> = {
  exact: 'exact address',
  street: 'street',
  town: 'town only – confirm',
}
