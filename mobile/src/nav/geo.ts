// Small planar geometry for navigation: distances in metres, snapping a position onto the route polyline,
// points along it (simulated drive) and bearings. Local equirectangular projection: exact enough for a few km.
import type { LatLng } from '../shared/lib/geo'

const R = 6_371_000
const RAD = Math.PI / 180

export function distM(a: LatLng, b: LatLng): number {
  const dLat = (b[0] - a[0]) * RAD
  const dLng = (b[1] - a[1]) * RAD
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Initial bearing a -> b, degrees 0..360 (0 = north). */
export function bearing(a: LatLng, b: LatLng): number {
  const f1 = a[0] * RAD
  const f2 = b[0] * RAD
  const dl = (b[1] - a[1]) * RAD
  const y = Math.sin(dl) * Math.cos(f2)
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

export interface Polyline {
  points: LatLng[]
  /** cum[i] = metres along the line at points[i]. */
  cum: number[]
  length: number
}

export function polyline(points: LatLng[]): Polyline {
  const cum = [0]
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distM(points[i - 1], points[i]))
  return { points, cum, length: cum[cum.length - 1] ?? 0 }
}

export interface Snap {
  /** Closest point on the line. */
  at: LatLng
  /** Segment index (points[seg] -> points[seg + 1]). */
  seg: number
  /** Metres along the line. */
  along: number
  /** Metres from the position to the line. */
  off: number
}

function snapSegment(line: Polyline, p: LatLng, i: number): Snap {
  const a = line.points[i]
  const b = line.points[i + 1] ?? a
  const kx = Math.cos(p[0] * RAD) * R * RAD
  const ky = R * RAD
  const ax = (a[1] - p[1]) * kx
  const ay = (a[0] - p[0]) * ky
  const bx = (b[1] - p[1]) * kx
  const by = (b[0] - p[0]) * ky
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
  const x = ax + t * dx
  const y = ay + t * dy
  const at: LatLng = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
  return { at, seg: i, along: line.cum[i] + t * (line.cum[i + 1] - line.cum[i] || 0), off: Math.hypot(x, y) }
}

/**
 * Snap p onto the line. Searches forward from the last segment first (so a route that passes the same street twice
 * does not jump ahead), then the whole line if that window is far off.
 */
export function snap(line: Polyline, p: LatLng, fromSeg = 0, windowM = 1500): Snap {
  const n = Math.max(1, line.points.length - 1)
  let best: Snap | null = null
  const start = Math.max(0, fromSeg - 2)
  for (let i = start; i < n; i++) {
    if (line.cum[i] - (line.cum[start] ?? 0) > windowM) break
    const s = snapSegment(line, p, i)
    if (!best || s.off < best.off) best = s
  }
  if (best && best.off < 40) return best
  for (let i = 0; i < n; i++) {
    const s = snapSegment(line, p, i)
    if (!best || s.off < best.off) best = s
  }
  return best!
}

/** The point `along` metres down the line, with the travel bearing there. */
export function pointAt(line: Polyline, along: number): { at: LatLng; seg: number; heading: number } {
  const pts = line.points
  if (pts.length < 2) return { at: pts[0], seg: 0, heading: 0 }
  const d = Math.max(0, Math.min(line.length, along))
  let i = 0
  while (i < pts.length - 2 && line.cum[i + 1] < d) i++
  const segLen = line.cum[i + 1] - line.cum[i] || 1
  const t = (d - line.cum[i]) / segLen
  const a = pts[i]
  const b = pts[i + 1]
  return { at: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], seg: i, heading: bearing(a, b) }
}

/** "350 m", "1.2 km", "15 km". */
export function fmtDist(m: number): string {
  if (!Number.isFinite(m)) return '–'
  if (m < 1000) return `${m < 100 ? Math.max(0, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} m`
  return m < 10_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`
}

/** The same, for speech: "350 metres", "1.2 kilometres". */
export function sayDist(m: number): string {
  if (m < 1000) return `${m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50} metres`
  const km = m < 10_000 ? (m / 1000).toFixed(1) : String(Math.round(m / 1000))
  return `${km} kilometres`
}
