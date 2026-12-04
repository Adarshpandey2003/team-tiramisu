// Everyone who can sign in: the dispatch centre, each ambulance unit, each stroke-unit hospital, the region view.
// The login search runs over this list, so typing "rtw md 1", "ukmd" or "magdeburg" finds the right workspace.
import type { Unit } from '../api/client'
import type { Hospital, Role } from '../api/types'
import { DISPATCH_IDENTITY, REGION_IDENTITY } from './session'

export interface Identity {
  role: Role
  id: string
  name: string
  /** One short line under the name, e.g. "Thrombectomy centre, Magdeburg". */
  detail: string
  /** Extra search words. */
  keywords: string
}

export const identityKey = (i: { role: Role; id: string }) => `${i.role}:${i.id}`

/** Contract demo units, offered while the backend is down so the ambulance view stays reachable. */
export const DEMO_UNITS: Unit[] = [
  { id: 'RTW-MD-1', name: 'RTW Magdeburg 1', base_lat: 52.127, base_lng: 11.629 },
  { id: 'RTW-SAW-1', name: 'RTW Salzwedel 1', base_lat: 52.853, base_lng: 11.154 },
  { id: 'RTW-HAL-1', name: 'RTW Halle 1', base_lat: 51.483, base_lng: 11.97 },
  { id: 'RTW-WR-1', name: 'RTW Wernigerode 1', base_lat: 51.835, base_lng: 10.785 },
]

export function buildDirectory(units: Unit[] | undefined, hospitals: Hospital[] | undefined): Identity[] {
  const strokeUnits = (hospitals ?? [])
    .filter((h) => h.stroke_unit)
    .sort((a, b) => Number(b.thrombectomy) - Number(a.thrombectomy) || a.name.localeCompare(b.name, 'de'))
  return [
    { ...DISPATCH_IDENTITY, detail: 'Call desk for 112 calls', keywords: 'dispatch leitstelle ils 112 notruf call desk taker' },
    ...(units ?? []).map((u) => ({
      role: 'ambulance' as const,
      id: u.id,
      name: u.name,
      detail: 'Ambulance crew',
      keywords: 'ambulance rtw crew paramedic unit',
    })),
    ...strokeUnits.map((h) => ({
      role: 'hospital' as const,
      id: h.id,
      name: h.name,
      detail: `${h.thrombectomy ? 'Thrombectomy centre' : 'Stroke unit'}, ${h.city}`,
      keywords: `hospital klinik klinikum ${h.city} ${h.thrombectomy ? 'thrombectomy' : ''} stroke unit`,
    })),
    { ...REGION_IDENTITY, detail: 'For judges and planners', keywords: 'region map heatmap jury judge observer planner' },
  ]
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
const compact = (s: string) => fold(s).replace(/[^a-z0-9]/g, '')

/** Best matches first: exact id, id prefix, name prefix, then any word of name, detail or keywords. */
export function searchDirectory(dir: Identity[], query: string): Identity[] {
  const q = compact(query)
  if (!q) return []
  const words = fold(query).split(/[^a-z0-9]+/).filter(Boolean)
  const scored = dir.map((i) => {
    const id = compact(i.id)
    const name = compact(i.name)
    const hay = fold(`${i.id} ${i.name} ${i.detail} ${i.keywords}`)
    let score = 0
    if (id === q) score = 100
    else if (id.startsWith(q)) score = 80
    else if (name.startsWith(q)) score = 60
    else if (words.every((w) => hay.split(/[^a-z0-9]+/).some((t) => t.startsWith(w)))) score = 40
    else if (hay.replace(/[^a-z0-9]/g, '').includes(q)) score = 20
    return { i, score }
  })
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.i)
}

/** One way into each workspace, for the empty search: last used unit / hospital first. */
export function quickStart(dir: Identity[], lastUnit: string | null, lastHospital: string | null): Identity[] {
  const pick = (role: Role, preferred: (string | null)[]) =>
    preferred.map((id) => dir.find((i) => i.role === role && i.id === id)).find(Boolean) ?? dir.find((i) => i.role === role)
  return [
    pick('dispatch', []),
    pick('ambulance', [lastUnit, 'RTW-MD-1']),
    pick('hospital', [lastHospital, 'UKMD']),
    pick('region', []),
  ].filter((i): i is Identity => !!i)
}
