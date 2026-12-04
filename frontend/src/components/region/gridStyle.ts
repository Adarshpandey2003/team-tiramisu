// Pure helpers for the Region heatmap: cell classification, colours, lattice lookup and summary stats.
// No React / Leaflet imports so they stay trivially testable.

import type { RegionGrid } from '../../api/client'
import type { RegionCellProps } from '../../api/types'

/** How a grid cell is drawn. */
export type CellKind = 'mothership' | 'drip_and_ship' | 'same'

export const CELL_COLORS: Record<CellKind, string> = {
  // Canvas fills need concrete colours; these read on both the light and the dark base map.
  mothership: '#2563EB',
  drip_and_ship: '#64748B',
  same: '#94A3B8',
}

/** Value range per strategy over the current grid; intensities are relative to it (see the legend). */
export interface GridScale {
  saved: [number, number] | null
  needle: [number, number] | null
}

/**
 * `same`: the nearest stroke unit already does thrombectomy, so both strategies go to the same hospital.
 * Otherwise the engine's recommended strategy for that cell.
 */
export function cellKind(p: RegionCellProps): CellKind {
  if (p.nearest_su_id === p.nearest_tc_id) return 'same'
  return p.best === 'mothership' ? 'mothership' : 'drip_and_ship'
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))

const ramp = (v: number, range: [number, number] | null) =>
  !range || range[1] - range[0] < 0.5 ? 0.5 : clamp01((v - range[0]) / (range[1] - range[0]))

/**
 * Fill opacity: mothership cells by minutes saved to groin, drip-and-ship cells by how much sooner lysis
 * starts at the nearest stroke unit (`needle_delay_min` = extra drive of going direct), both relative to the
 * range over the current grid so differences stay visible at every RACE / LKW setting.
 */
export function cellOpacity(p: RegionCellProps, kind: CellKind, scale: GridScale): number {
  if (kind === 'same') return 0.22
  if (kind === 'mothership') return 0.3 + 0.55 * ramp(p.minutes_saved_groin, scale.saved)
  return 0.2 + 0.45 * ramp(p.needle_delay_min, scale.needle)
}

/** Min/max minutes saved (mothership cells) and lysis minutes gained (drip-and-ship cells). */
export function gridScale(grid: RegionGrid | undefined): GridScale {
  let saved: [number, number] | null = null
  let needle: [number, number] | null = null
  const widen = (r: [number, number] | null, v: number): [number, number] =>
    r ? [Math.min(r[0], v), Math.max(r[1], v)] : [v, v]
  for (const f of grid?.features ?? []) {
    const kind = cellKind(f.properties)
    if (kind === 'mothership') saved = widen(saved, f.properties.minutes_saved_groin)
    else if (kind === 'drip_and_ship') needle = widen(needle, f.properties.needle_delay_min)
  }
  return { saved, needle }
}

/** Lattice steps in degrees. The backend sends `cell_size_lng_deg` as an extra key; fall back to a 52°N estimate. */
export function gridSteps(grid: RegionGrid): { dlat: number; dlng: number } {
  const dlat = grid.cell_size_deg
  const extra = (grid as RegionGrid & { cell_size_lng_deg?: number }).cell_size_lng_deg
  const dlng = typeof extra === 'number' && extra > 0 ? extra : dlat / Math.cos((52 * Math.PI) / 180)
  return { dlat, dlng }
}

/** O(1) point → cell lookup on the regular lattice (nearest lattice node, null outside the grid). */
export function buildCellIndex(grid: RegionGrid) {
  const { dlat, dlng } = gridSteps(grid)
  const first = grid.features[0]?.geometry.coordinates
  const lat0 = first ? first[1] : 0
  const lng0 = first ? first[0] : 0
  const key = (lat: number, lng: number) => `${Math.round((lat - lat0) / dlat)}:${Math.round((lng - lng0) / dlng)}`
  const map = new Map<string, { lat: number; lng: number; props: RegionCellProps }>()
  for (const f of grid.features) {
    const [lng, lat] = f.geometry.coordinates
    map.set(key(lat, lng), { lat, lng, props: f.properties })
  }
  return { lookup: (lat: number, lng: number) => map.get(key(lat, lng)) ?? null, size: map.size }
}

export interface GridSummary {
  total: number
  mothership: number
  drip: number
  same: number
  /** Share of all cells where going direct is recommended (0–1). */
  mothershipShare: number
  /** Median minutes saved to groin over mothership cells (null if none). */
  medianSaved: number | null
  maxSaved: number | null
}

export function summarizeGrid(grid: RegionGrid | undefined): GridSummary | null {
  if (!grid || grid.features.length === 0) return null
  let mothership = 0
  let drip = 0
  let same = 0
  const saved: number[] = []
  for (const f of grid.features) {
    const kind = cellKind(f.properties)
    if (kind === 'same') same++
    else if (kind === 'mothership') {
      mothership++
      saved.push(f.properties.minutes_saved_groin)
    } else drip++
  }
  saved.sort((a, b) => a - b)
  const total = grid.features.length
  const mid = saved.length >> 1
  const medianSaved = saved.length === 0 ? null : saved.length % 2 ? saved[mid] : (saved[mid - 1] + saved[mid]) / 2
  return {
    total,
    mothership,
    drip,
    same,
    mothershipShare: mothership / total,
    medianSaved,
    maxSaved: saved.length ? saved[saved.length - 1] : null,
  }
}
