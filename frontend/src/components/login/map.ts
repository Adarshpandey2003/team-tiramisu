// Map pieces for the ambulance and region sign-in scenes: towns around Saxony-Anhalt, a flat projection, a road-like
// network between the towns, the trip a stroke patient makes, and the region grid as dots. Pure, so node can check it
// (map.selfcheck.ts).
import type { RegionGrid } from '../../api/client.ts'
import type { Hospital } from '../../api/types.ts'
import { haversineKm } from '../../lib/geo.ts'
import { cellKind, summarizeGrid, type CellKind } from '../region/gridStyle.ts'
import { polyline, seeded, type Pt } from './neurons.ts'
import { smooth } from './vessels.ts'

export interface Place {
  name: string
  lat: number
  lng: number
}
type At = Pick<Place, 'lat' | 'lng'>
export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
export type Rect = [x0: number, y0: number, x1: number, y1: number]

/** Towns in and around Saxony-Anhalt, rounded (public geography). Context for the map scenes, never routing data. */
export const TOWNS: Place[] = `
  Salzwedel 52.85 11.15, Lüchow 52.97 11.15, Uelzen 52.97 10.56, Wittingen 52.73 10.74, Gifhorn 52.48 10.55,
  Wolfsburg 52.42 10.79, Braunschweig 52.27 10.52, Helmstedt 52.23 11.01, Oebisfelde 52.43 10.99, Klötze 52.63 11.17,
  Gardelegen 52.53 11.39, Arendsee 52.88 11.49, Seehausen 52.89 11.75, Osterburg 52.79 11.75, Havelberg 52.82 12.07,
  Stendal 52.61 11.86, Tangermünde 52.54 11.97, Genthin 52.41 12.16, Brandenburg 52.41 12.53, Burg 52.27 11.86,
  Wolmirstedt 52.25 11.63, Haldensleben 52.29 11.41, Magdeburg 52.13 11.64, Wanzleben 52.06 11.44,
  Oschersleben 52.03 11.23, Schönebeck 52.02 11.74, Calbe 51.91 11.78, Zerbst 51.97 12.08, Staßfurt 51.86 11.58,
  Halberstadt 51.9 11.05, Wernigerode 51.84 10.79, Goslar 51.91 10.43, Quedlinburg 51.79 11.14, Aschersleben 51.76 11.46,
  Bernburg 51.79 11.74, Köthen 51.75 11.97, Dessau 51.83 12.24, Wittenberg 51.87 12.65, Jessen 51.79 12.96,
  Bitterfeld 51.62 12.33, Hettstedt 51.65 11.51, Eisleben 51.53 11.55, Sangerhausen 51.47 11.3, Nordhausen 51.5 10.79,
  Halle 51.48 11.97, Merseburg 51.36 11.99, Leipzig 51.34 12.37, Weißenfels 51.2 11.97, Naumburg 51.15 11.81,
  Zeitz 51.05 12.14`
  .split(',')
  .map((s) => {
    const [name, lat, lng] = s.trim().split(' ')
    return { name, lat: Number(lat), lng: Number(lng) }
  })

export const km = (a: At, b: At) => haversineKm([a.lat, a.lng], [b.lat, b.lng])
const nearest = <T extends At>(p: At, list: T[]) => list.map((h) => ({ h, d: km(p, h) })).sort((a, b) => a.d - b.d)[0]

/** A flat projection that fits `points` into `box`, at least `minKm` across. `scale` is units per km. */
export function fitView(points: At[], box: Box, minKm = 0) {
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length
  const kx = 111.32 * Math.cos((lat0 * Math.PI) / 180)
  const ky = 110.57
  const xs = points.map((p) => p.lng * kx)
  const ys = points.map((p) => -p.lat * ky)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const scale = Math.min((box.x1 - box.x0) / Math.max(x1 - x0, minKm), (box.y1 - box.y0) / Math.max(y1 - y0, minKm))
  const cx = (box.x0 + box.x1) / 2 - ((x0 + x1) / 2) * scale
  const cy = (box.y0 + box.y1) / 2 - ((y0 + y1) / 2) * scale
  return { scale, project: (p: At): Pt => ({ x: cx + p.lng * kx * scale, y: cy - p.lat * ky * scale }) }
}

/** Every place joined to its three nearest: enough roads to read as a map, few enough to stay calm. */
function network(nodes: At[]): [number, number][] {
  const edges = new Map<string, [number, number]>()
  nodes.forEach((a, i) =>
    nodes
      .map((b, j) => ({ j, d: j === i ? Infinity : km(a, b) }))
      .sort((p, q) => p.d - q.d)
      .slice(0, 3)
      .forEach(({ j }) => edges.set(`${Math.min(i, j)}:${Math.max(i, j)}`, [Math.min(i, j), Math.max(i, j)])),
  )
  return [...edges.values()]
}

/** Shortest way through the network (Dijkstra; a few dozen nodes, so no heap). Straight across if cut off. */
function shortest(nodes: At[], edges: [number, number][], from: number, to: number): number[] {
  const next = nodes.map(() => [] as number[])
  for (const [a, b] of edges) {
    next[a].push(b)
    next[b].push(a)
  }
  const dist = nodes.map((_, i) => (i === from ? 0 : Infinity))
  const prev = nodes.map(() => -1)
  const done = nodes.map(() => false)
  for (;;) {
    let u = -1
    for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i
    if (u < 0 || u === to) break
    done[u] = true
    for (const v of next[u]) {
      const d = dist[u] + km(nodes[u], nodes[v])
      if (d < dist[v]) [dist[v], prev[v]] = [d, u]
    }
  }
  if (dist[to] === Infinity) return [from, to]
  const path = [to]
  while (path[0] !== from) path.unshift(prev[path[0]])
  return path
}

/** A country road from a to b: it bends a little at every scale. Seeded per road, so it looks the same both ways. */
function road(a: Pt, b: Pt, seed: number): Pt[] {
  const rand = seeded(seed)
  let pts = [a, b]
  for (const amp of [0.1, 0.07, 0.05]) {
    const out = [pts[0]]
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]]
      const off = (rand() - 0.5) * 2 * amp
      out.push({ x: (p.x + q.x) / 2 - (q.y - p.y) * off, y: (p.y + q.y) / 2 + (q.x - p.x) * off }, q)
    }
    pts = out
  }
  return smooth(pts, 4)
}

const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/** Where a label goes: right of its point, or left of it near the right edge. */
export function labelSide(at: Pt, box: Box): 'start' | 'end' {
  return at.x > box.x1 - 140 ? 'end' : 'start'
}

/** Town labels that fit: nearest the middle of the map first, each kept clear of `taken` and of the others. */
function fitLabels(towns: { name: string; at: Pt }[], box: Box, taken: Rect[], size: number) {
  const mid = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }
  const rects = [...taken]
  return towns
    .slice()
    .sort((a, b) => Math.hypot(a.at.x - mid.x, a.at.y - mid.y) - Math.hypot(b.at.x - mid.x, b.at.y - mid.y))
    .filter((t) => {
      const w = t.name.length * size * 0.6 + 10
      const side = labelSide(t.at, box)
      const r: Rect = side === 'start' ? [t.at.x - 4, t.at.y - size, t.at.x + w, t.at.y + 6] : [t.at.x - w, t.at.y - size, t.at.x + 4, t.at.y + 6]
      if (rects.some((o) => overlaps(o, r))) return false
      rects.push(r)
      return true
    })
}

export interface Trip {
  patient: Place
  /** The nearest stroke unit when it cannot remove a clot; null when the nearest one can. */
  su: Hospital | null
  tc: Hospital
}

/** A patient with a large clot (RACE 7) near `base`: the place nearest the base whose nearest stroke unit cannot
 * remove the clot, so the scene can show the bypass. Without one nearby, the patient is at the base, direct. */
export function planTrip(base: At, hospitals: Hospital[]): Trip | null {
  const units = hospitals.filter((h) => h.stroke_unit)
  const centres = units.filter((h) => h.thrombectomy)
  if (!centres.length) return null
  const home = nearest(base, TOWNS)
  const spots: Place[] = [
    { name: home.d < 4 ? home.h.name : '', lat: base.lat, lng: base.lng },
    ...TOWNS.filter((t) => km(base, t) < 40).sort((a, b) => km(base, a) - km(base, b)),
  ]
  for (const patient of spots) {
    const su = nearest(patient, units)
    const tc = nearest(patient, centres)
    if (!su.h.thrombectomy && su.d > 4 && tc.d - su.d > 5 && tc.d < 110) return { patient, su: su.h, tc: tc.h }
  }
  return { patient: spots[0], su: null, tc: nearest(spots[0], centres).h }
}

type Side = 'start' | 'end'

export interface TripMap {
  roads: string[]
  toSu: string | null
  toTc: string
  towns: Pt[]
  labels: { name: string; at: Pt }[]
  hospitals: { at: Pt; tc: boolean }[]
  patient: Pt
  su: Pt | null
  tc: Pt
  /** Each trip label goes on the side its roads do not come from. */
  sides: { patient: Side; su: Side; tc: Side }
}

/** The trip on a map: both ways along the road network, with the towns and stroke units around it. Labels stay out
 * of `taken` (where the scene's own text sits) and clear of the trip's three places. */
export function tripMap(trip: Trip, hospitals: Hospital[], box: Box, taken: Rect[]): TripMap {
  const nodes: Place[] = TOWNS.map((t) => ({ ...t }))
  const own = new Set<number>()
  /** A place on the trip takes over a town within 3 km (moved onto it), or joins the network on its own. */
  const attach = (p: At) => {
    let i = nodes.findIndex((t) => km(t, p) < 3)
    if (i < 0) i = nodes.push({ name: '', lat: p.lat, lng: p.lng }) - 1
    else nodes[i] = { ...nodes[i], lat: p.lat, lng: p.lng }
    own.add(i)
    return i
  }
  const start = attach(trip.patient)
  const suAt = trip.su ? attach(trip.su) : null
  const tcAt = attach(trip.tc)
  const edges = network(nodes)
  const toSu = suAt === null ? null : shortest(nodes, edges, start, suAt)
  const toTc = shortest(nodes, edges, start, tcAt)

  const { project } = fitView([...(toSu ?? []), ...toTc].map((i) => nodes[i]), box, 45)
  const at = nodes.map(project)
  const curve = new Map(edges.map(([i, j]) => [`${i}:${j}`, road(at[i], at[j], i * 1009 + j)]))
  const along = (path: number[]) =>
    path.slice(1).flatMap((j, k) => {
      const i = path[k]
      const pts = i < j ? curve.get(`${i}:${j}`) : curve.get(`${j}:${i}`)?.slice().reverse()
      return (pts ?? [at[i], at[j]]).slice(k === 0 ? 0 : 1)
    })
  const suWay = toSu && along(toSu)
  const tcWay = along(toTc)
  /** Where a road heads, a little way out from the place it starts at. */
  const heading = (pts: Pt[]) => pts.find((q) => Math.hypot(q.x - pts[0].x, q.y - pts[0].y) > 30) ?? pts[pts.length - 1]
  const away = (p: Pt, ways: Pt[][]): Side => {
    const side = ways.reduce((dx, w) => dx + heading(w).x - p.x, 0) > 0 ? 'end' : 'start'
    return side === 'start' && p.x > box.x1 - 30 ? 'end' : side === 'end' && p.x < box.x0 + 30 ? 'start' : side
  }
  const near = (p: Pt, m: number) => p.x > box.x0 - m && p.x < box.x1 + m && p.y > box.y0 - m && p.y < box.y1 + m
  const marks = [at[start], at[tcAt], ...(suAt === null ? [] : [at[suAt]])]
  const keep: Rect[] = [...taken, ...marks.map((p): Rect => [p.x - 150, p.y - 24, p.x + 150, p.y + 26])]

  return {
    roads: edges.filter(([i, j]) => near(at[i], 260) || near(at[j], 260)).map(([i, j]) => polyline(curve.get(`${i}:${j}`)!)),
    toSu: suWay && polyline(suWay),
    toTc: polyline(tcWay),
    towns: at.filter((p, i) => !own.has(i) && near(p, 240)),
    labels: fitLabels(
      nodes.flatMap((t, i) => (own.has(i) || !t.name || !near(at[i], 60) ? [] : [{ name: t.name, at: at[i] }])),
      box,
      keep,
      12,
    ),
    hospitals: hospitals.filter((h) => h.stroke_unit).flatMap((h) => {
      const p = project(h)
      return near(p, 240) ? [{ at: p, tc: h.thrombectomy }] : []
    }),
    patient: at[start],
    su: suAt === null ? null : at[suAt],
    tc: at[tcAt],
    sides: {
      patient: away(at[start], suWay ? [tcWay, suWay] : [tcWay]),
      su: suWay ? away(at[suAt!], [suWay.slice().reverse()]) : 'start',
      tc: away(at[tcAt], [tcWay.slice().reverse()]),
    },
  }
}

/** Reveal steps outward from the thrombectomy centres. */
export const BAND_KM = 10

export interface Pin {
  at: Pt
  town: string
  minutes: number
  kind: 'mothership' | 'drip_and_ship'
}

export interface RegionMap {
  /** Dots as zero-length strokes, grouped by reveal step and kind. */
  groups: { band: number; kind: CellKind; d: string }[]
  bands: number
  dot: number
  /** The centres the dots are counted out from, one per town, and how far the farthest dot is. */
  centres: { at: Pt; name: string }[]
  reach: number
  hospitals: { at: Pt; tc: boolean }[]
  /** Where going direct saves the most time, and where the stroke unit first gains the most. */
  pins: Pin[]
  share: number | null
}

export function regionMap(grid: RegionGrid, hospitals: Hospital[], box: Box): RegionMap | null {
  const cells = grid.features.map((f) => ({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], p: f.properties }))
  if (!cells.length) return null
  const { project, scale } = fitView(cells, box)
  const byId = new Map(hospitals.map((h) => [h.id, h]))
  const groups = new Map<string, { band: number; kind: CellKind; d: string }>()
  let bands = 1
  for (const c of cells) {
    const tc = byId.get(c.p.nearest_tc_id)
    const band = tc ? Math.floor(km(c, tc) / BAND_KM) : 0
    bands = Math.max(bands, band + 1)
    const kind = cellKind(c.p)
    const g = groups.get(`${band}:${kind}`) ?? { band, kind, d: '' }
    const p = project(c)
    g.d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}h0`
    groups.set(`${band}:${kind}`, g)
  }

  const used = new Set(cells.map((c) => c.p.nearest_tc_id))
  const centres: { at: Pt; name: string; h: Hospital }[] = []
  for (const h of hospitals) {
    if (h.thrombectomy && used.has(h.id) && !centres.some((c) => km(c.h, h) < 10)) centres.push({ at: project(h), name: h.city, h })
  }
  // Pins are named after a town in the grid, so a place in the state is never called after one across the border.
  const towns = TOWNS.filter((t) => cells.some((c) => km(t, c) < 4))
  const pin = (kind: Pin['kind'], minutes: (c: (typeof cells)[number]) => number): Pin[] => {
    const best = cells.filter((c) => cellKind(c.p) === kind).sort((a, b) => minutes(b) - minutes(a))[0]
    return best ? [{ at: project(best), town: nearest(best, towns.length ? towns : TOWNS).h.name, minutes: Math.round(minutes(best)), kind }] : []
  }

  return {
    groups: [...groups.values()],
    bands,
    dot: grid.cell_size_deg * 110.57 * scale * 0.62,
    centres: centres.map(({ at, name }) => ({ at, name })),
    reach: bands * BAND_KM * scale,
    hospitals: hospitals.filter((h) => h.stroke_unit).map((h) => ({ at: project(h), tc: h.thrombectomy })),
    pins: [...pin('mothership', (c) => c.p.minutes_saved_groin), ...pin('drip_and_ship', (c) => c.p.needle_delay_min)],
    share: summarizeGrid(grid)?.mothershipShare ?? null,
  }
}
