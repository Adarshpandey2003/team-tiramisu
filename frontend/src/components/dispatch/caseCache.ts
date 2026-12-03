import type { Unit } from '../../api/client'
import type { Case } from '../../api/types'
import { haversineKm } from '../../lib/geo'

export interface UnitWithDistance extends Unit {
  /** Straight-line km from the incident to the unit's base (null without a location). */
  km: number | null
}

/** Units sorted nearest-first by straight distance (unsorted when `at` is null). */
export function unitsByDistance(units: Unit[] | undefined, at: { lat: number; lng: number } | null): UnitWithDistance[] {
  const list = (units ?? []).map((u) => ({
    ...u,
    km: at ? haversineKm([at.lat, at.lng], [u.base_lat, u.base_lng]) : null,
  }))
  return at ? list.sort((a, b) => (a.km ?? 0) - (b.km ?? 0)) : list
}

/** Newest call first. */
export function sortCases(list: Case[]): Case[] {
  return [...list].sort((a, b) => Date.parse(b.timestamps.call) - Date.parse(a.timestamps.call))
}

/** Insert or replace a case in the cached `GET /api/cases` list (undefined stays undefined: let the fetch fill it). */
export function upsertCase(list: Case[] | undefined, c: Case): Case[] | undefined {
  if (!list) return list
  const i = list.findIndex((x) => x.id === c.id)
  if (i === -1) return sortCases([c, ...list])
  const next = list.slice()
  next[i] = c
  return next
}

export function removeCase(list: Case[] | undefined, id: string): Case[] | undefined {
  return list?.filter((c) => c.id !== id)
}
