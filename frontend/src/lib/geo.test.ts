import { describe, expect, it } from 'vitest'
import type { Decision, Hospital, StrategyResult } from '../api/types'
import {
  PLACES,
  SAXONY_ANHALT_BOUNDS,
  boundsOf,
  fmtLatLng,
  geoJsonToPolylines,
  haversineKm,
  inBounds,
  parseLatLng,
  routesFromDecision,
  type LatLng,
} from './geo'

describe('haversineKm', () => {
  it('one degree of latitude is ~111.2 km', () => {
    expect(haversineKm([0, 0], [1, 0])).toBeCloseTo(111.195, 2)
  })
  it('is zero for the same point and symmetric', () => {
    expect(haversineKm(PLACES.magdeburg, PLACES.magdeburg)).toBe(0)
    expect(haversineKm(PLACES.magdeburg, PLACES.halle)).toBeCloseTo(haversineKm(PLACES.halle, PLACES.magdeburg), 9)
  })
  it('Magdeburg to Halle is ~75 km straight line', () => {
    const km = haversineKm(PLACES.magdeburg, PLACES.halle)
    expect(km).toBeGreaterThan(72)
    expect(km).toBeLessThan(78)
  })
})

describe('inBounds', () => {
  it('accepts demo places and rejects far-away points', () => {
    for (const p of Object.values(PLACES)) expect(inBounds(p)).toBe(true)
    expect(inBounds([48.137, 11.575])).toBe(false) // Munich
    expect(inBounds([52.52, 13.405])).toBe(false) // Berlin (east of 13.3)
  })
  it('includes the box edges', () => {
    expect(inBounds(SAXONY_ANHALT_BOUNDS[0])).toBe(true)
    expect(inBounds(SAXONY_ANHALT_BOUNDS[1])).toBe(true)
  })
})

describe('parseLatLng', () => {
  it('parses comma, semicolon and space separated pairs', () => {
    expect(parseLatLng('52.12, 11.63')).toEqual([52.12, 11.63])
    expect(parseLatLng(' 52.12;11.63 ')).toEqual([52.12, 11.63])
    expect(parseLatLng('52.12 11.63')).toEqual([52.12, 11.63])
    expect(parseLatLng('-33.9,151.2')).toEqual([-33.9, 151.2])
    expect(parseLatLng('52,11')).toEqual([52, 11])
  })
  it('rejects garbage and out-of-range values', () => {
    expect(parseLatLng('')).toBeNull()
    expect(parseLatLng('Salzwedel')).toBeNull()
    expect(parseLatLng('91, 10')).toBeNull()
    expect(parseLatLng('52, 181')).toBeNull()
    expect(parseLatLng('52,12, 11,63')).toBeNull() // German decimal commas are ambiguous
  })
})

describe('fmtLatLng', () => {
  it('formats tuples and objects with 4 decimals by default', () => {
    expect(fmtLatLng([52.12051, 11.62759])).toBe('52.1205, 11.6276')
    expect(fmtLatLng({ lat: 52.85, lng: 11.15 }, 2)).toBe('52.85, 11.15')
  })
})

describe('boundsOf', () => {
  it('returns null for no points', () => {
    expect(boundsOf([])).toBeNull()
  })
  it('wraps all points and pads', () => {
    const pts: LatLng[] = [
      [52, 11],
      [51, 12],
      [52.5, 11.5],
    ]
    expect(boundsOf(pts)).toEqual([
      [51, 11],
      [52.5, 12],
    ])
    expect(boundsOf([[52, 11]], 0.5)).toEqual([
      [51.5, 10.5],
      [52.5, 11.5],
    ])
  })
})

describe('geoJsonToPolylines', () => {
  const line: GeoJSON.LineString = {
    type: 'LineString',
    coordinates: [
      [11.1, 52.8],
      [11.2, 52.9],
    ],
  }

  it('flips [lng, lat] to [lat, lng]', () => {
    expect(geoJsonToPolylines(line)).toEqual([
      [
        [52.8, 11.1],
        [52.9, 11.2],
      ],
    ])
  })
  it('walks features, collections and multi-lines; ignores other geometries', () => {
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: line },
        { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [11, 52] } },
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'MultiLineString',
            coordinates: [
              [
                [1, 2],
                [3, 4],
              ],
              [[5, 6]],
            ],
          },
        },
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'GeometryCollection', geometries: [line] },
        },
      ],
    }
    const out = geoJsonToPolylines(fc)
    expect(out).toHaveLength(4)
    expect(out[1]).toEqual([
      [2, 1],
      [4, 3],
    ])
    expect(out[2]).toEqual([[6, 5]])
  })
  it('handles null', () => {
    expect(geoJsonToPolylines(null)).toEqual([])
    expect(geoJsonToPolylines(undefined)).toEqual([])
  })
})

describe('routesFromDecision', () => {
  const hospital = (id: string, lat: number, lng: number, thrombectomy: boolean): Hospital => ({
    id,
    name: id,
    city: id,
    state: 'ST',
    lat,
    lng,
    stroke_unit: true,
    thrombectomy,
    level: 'test',
    verified: false,
    source: null,
  })
  const hospitals: Record<string, Hospital> = {
    UEL: hospital('UEL', 52.97, 10.56, false),
    LG: hospital('LG', 53.24, 10.41, true),
  }
  const strategy = (key: StrategyResult['key'], first: string, tc: string, geometry: GeoJSON.FeatureCollection | null = null): StrategyResult => ({
    key,
    label: key,
    first_hospital_id: first,
    thrombectomy_hospital_id: tc,
    drive_to_first_min: 0,
    transfer_drive_min: null,
    needle_min: null,
    groin_min: 0,
    onset_to_needle_min: null,
    onset_to_groin_min: null,
    geometry,
  })
  const decision = (strategies: StrategyResult[]): Decision => ({
    recommended: 'mothership',
    recommended_hospital_id: 'LG',
    lvo_suspected: true,
    lysis_possible: true,
    nearest_stroke_unit_id: 'UEL',
    nearest_thrombectomy_id: 'LG',
    strategies,
    baseline_hospital_id: 'UEL',
    minutes_saved_groin: 101.7,
    minutes_saved_needle: -28.1,
    explanation: [],
    constants_version: 'test',
    routing_provider: 'matrix',
  })
  const incident: LatLng = [52.85, 11.15]

  it('returns nothing without a decision', () => {
    expect(routesFromDecision(null, hospitals, incident)).toEqual([])
  })

  it('falls back to straight segments incident -> first -> thrombectomy center', () => {
    const routes = routesFromDecision(
      decision([strategy('drip_and_ship', 'UEL', 'LG'), strategy('mothership', 'LG', 'LG')]),
      hospitals,
      incident,
    )
    expect(routes).toEqual([
      {
        id: 'drip_and_ship',
        strategy: 'drip_and_ship',
        lines: [[incident, [52.97, 10.56], [53.24, 10.41]]],
        recommended: false,
      },
      // same first hospital and thrombectomy center: not duplicated
      { id: 'mothership', strategy: 'mothership', lines: [[incident, [53.24, 10.41]]], recommended: true },
    ])
  })

  it('prefers road geometry when present', () => {
    const geometry: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [11.15, 52.85],
              [10.41, 53.24],
            ],
          },
        },
      ],
    }
    const [r] = routesFromDecision(decision([strategy('mothership', 'LG', 'LG', geometry)]), hospitals, null)
    expect(r.lines).toEqual([
      [
        [52.85, 11.15],
        [53.24, 10.41],
      ],
    ])
  })

  it('draws nothing without geometry, incident or known hospitals', () => {
    const d = decision([strategy('mothership', 'LG', 'LG')])
    expect(routesFromDecision(d, hospitals, null)[0].lines).toEqual([])
    expect(routesFromDecision(d, {}, incident)[0].lines).toEqual([])
  })
})
