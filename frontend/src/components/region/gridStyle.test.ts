import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import type { RegionCellProps, RegionGrid } from '../../api/types'
import { errorText } from './errorText'
import { buildCellIndex, cellKind, cellOpacity, gridScale, gridSteps, summarizeGrid } from './gridStyle'

const props = (p: Partial<RegionCellProps> = {}): RegionCellProps => ({
  best: 'drip_and_ship',
  minutes_saved_groin: 0,
  needle_delay_min: 0,
  nearest_su_id: 'SU',
  nearest_tc_id: 'TC',
  ...p,
})

const cell = (lat: number, lng: number, p: Partial<RegionCellProps> = {}): RegionGrid['features'][number] => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lng, lat] },
  properties: props(p),
})

const grid = (features: RegionGrid['features'], extra: Partial<RegionGrid> = {}): RegionGrid => ({
  type: 'FeatureCollection',
  features,
  cell_size_deg: 0.027,
  ...extra,
})

const mother = (saved: number) => props({ best: 'mothership', minutes_saved_groin: saved })
const drip = (needle: number) => props({ best: 'drip_and_ship', needle_delay_min: needle })
const same = props({ nearest_su_id: 'KMD', nearest_tc_id: 'KMD', best: 'mothership', minutes_saved_groin: 0 })

describe('cellKind', () => {
  it('classifies cells', () => {
    expect(cellKind(mother(30))).toBe('mothership')
    expect(cellKind(drip(10))).toBe('drip_and_ship')
    // the nearest stroke unit already does thrombectomy: both strategies go to the same place
    expect(cellKind(same)).toBe('same')
  })
})

describe('gridScale', () => {
  it('tracks the range per strategy and ignores "same" cells', () => {
    const g = grid([
      cell(52, 11, { best: 'mothership', minutes_saved_groin: 40 }),
      cell(52, 11.1, { best: 'mothership', minutes_saved_groin: 10 }),
      cell(52, 11.2, { best: 'drip_and_ship', needle_delay_min: 35 }),
      cell(52, 11.3, { nearest_su_id: 'X', nearest_tc_id: 'X', best: 'mothership', minutes_saved_groin: 999 }),
    ])
    expect(gridScale(g)).toEqual({ saved: [10, 40], needle: [35, 35] })
  })
  it('is empty for no grid', () => {
    expect(gridScale(undefined)).toEqual({ saved: null, needle: null })
  })
})

describe('cellOpacity', () => {
  const scale = { saved: [10, 30] as [number, number], needle: [0, 40] as [number, number] }

  it('ramps mothership cells by minutes saved within the grid range', () => {
    expect(cellOpacity(mother(10), 'mothership', scale)).toBeCloseTo(0.3)
    expect(cellOpacity(mother(20), 'mothership', scale)).toBeCloseTo(0.575)
    expect(cellOpacity(mother(30), 'mothership', scale)).toBeCloseTo(0.85)
    expect(cellOpacity(mother(100), 'mothership', scale)).toBeCloseTo(0.85) // clamped
    expect(cellOpacity(mother(-5), 'mothership', scale)).toBeCloseTo(0.3)
  })
  it('ramps drip-and-ship cells by lysis minutes gained', () => {
    expect(cellOpacity(drip(0), 'drip_and_ship', scale)).toBeCloseTo(0.2)
    expect(cellOpacity(drip(40), 'drip_and_ship', scale)).toBeCloseTo(0.65)
  })
  it('uses the midpoint when the range is missing or degenerate', () => {
    expect(cellOpacity(mother(10), 'mothership', { saved: null, needle: null })).toBeCloseTo(0.575)
    expect(cellOpacity(mother(10), 'mothership', { saved: [10, 10.2], needle: null })).toBeCloseTo(0.575)
  })
  it('draws "same" cells flat', () => {
    expect(cellOpacity(same, 'same', scale)).toBe(0.22)
  })
})

describe('gridSteps', () => {
  it('uses cell_size_lng_deg when the backend sends it', () => {
    expect(gridSteps(grid([], { cell_size_deg: 0.027, cell_size_lng_deg: 0.044 }))).toEqual({ dlat: 0.027, dlng: 0.044 })
  })
  it('falls back to a 52°N estimate', () => {
    const { dlat, dlng } = gridSteps(grid([], { cell_size_deg: 0.027 }))
    expect(dlat).toBe(0.027)
    expect(dlng).toBeCloseTo(0.027 / Math.cos((52 * Math.PI) / 180), 9)
    expect(gridSteps(grid([], { cell_size_lng_deg: 0 })).dlng).toBeCloseTo(dlng, 9)
  })
})

describe('buildCellIndex', () => {
  const dlat = 0.1
  const dlng = 0.2
  const g = grid(
    [
      cell(52.0, 11.0, { minutes_saved_groin: 1 }),
      cell(52.1, 11.0, { minutes_saved_groin: 2 }),
      cell(52.0, 11.2, { minutes_saved_groin: 3 }),
      // a hole at (52.1, 11.2)
    ],
    { cell_size_deg: dlat, cell_size_lng_deg: dlng },
  )
  const idx = buildCellIndex(g)

  it('maps a click to the nearest lattice node', () => {
    expect(idx.size).toBe(3)
    expect(idx.lookup(52.0, 11.0)?.props.minutes_saved_groin).toBe(1)
    expect(idx.lookup(52.04, 11.09)?.props.minutes_saved_groin).toBe(1)
    expect(idx.lookup(52.06, 10.95)?.props.minutes_saved_groin).toBe(2)
    expect(idx.lookup(51.97, 11.15)).toMatchObject({ lat: 52.0, lng: 11.2 })
  })
  it('returns null outside the grid and in holes', () => {
    expect(idx.lookup(52.1, 11.2)).toBeNull()
    expect(idx.lookup(53.5, 11.0)).toBeNull()
    expect(idx.lookup(52.0, 9.0)).toBeNull()
  })
  it('handles an empty grid', () => {
    const empty = buildCellIndex(grid([]))
    expect(empty.size).toBe(0)
    expect(empty.lookup(52, 11)).toBeNull()
  })
})

describe('summarizeGrid', () => {
  it('counts kinds and computes the median of minutes saved (even count)', () => {
    const s = summarizeGrid(
      grid([
        cell(52, 11, { best: 'mothership', minutes_saved_groin: 40 }),
        cell(52, 11.1, { best: 'mothership', minutes_saved_groin: 10 }),
        cell(52, 11.2, { best: 'mothership', minutes_saved_groin: 100 }),
        cell(52, 11.3, { best: 'mothership', minutes_saved_groin: 20 }),
        cell(52, 11.4, { best: 'drip_and_ship' }),
        cell(52, 11.5, { nearest_su_id: 'X', nearest_tc_id: 'X' }),
      ]),
    )
    expect(s).toEqual({
      total: 6,
      mothership: 4,
      drip: 1,
      same: 1,
      mothershipShare: 4 / 6,
      medianSaved: 30,
      maxSaved: 100,
    })
  })
  it('median with an odd count, null without mothership cells', () => {
    const odd = summarizeGrid(grid([1, 5, 3].map((v, i) => cell(52, 11 + i / 10, { best: 'mothership', minutes_saved_groin: v }))))
    expect(odd?.medianSaved).toBe(3)
    const none = summarizeGrid(grid([cell(52, 11, { best: 'drip_and_ship' })]))
    expect(none).toMatchObject({ mothership: 0, mothershipShare: 0, medianSaved: null, maxSaved: null })
  })
  it('is null for missing or empty grids', () => {
    expect(summarizeGrid(undefined)).toBeNull()
    expect(summarizeGrid(grid([]))).toBeNull()
  })
})

describe('errorText', () => {
  it('maps network and gateway failures to "backend not reachable"', () => {
    for (const status of [0, 502, 503, 504]) {
      expect(errorText(new ApiError(status, 'whatever', null))).toBe('backend not reachable')
    }
  })
  it('keeps the server message otherwise', () => {
    expect(errorText(new ApiError(422, 'race must be 0-9', null))).toBe('race must be 0-9')
    expect(errorText(new Error('boom'))).toBe('boom')
    expect(errorText(new Error(''))).toBe('request failed')
    expect(errorText('string error')).toBe('request failed')
  })
})
