// Turn-by-turn route for the navigation view: GET /api/routing/geometry?steps=1 on our backend (which asks OSRM).
// The phone's position goes to our backend only; it is used for this one request and never stored or logged there.
import { request } from '../shared/api/client'
import type { LatLng } from '../shared/lib/geo'
import { distM, polyline, snap, type Polyline } from './geo'

/** One maneuver, as the backend sends it (docs/api-contract.md, "Turn-by-turn navigation"). */
export interface NavStep {
  instruction: string
  type: string
  modifier: string | null
  exit: number | null
  name: string
  distance_m: number
  duration_s: number
  /** [lng, lat] */
  location: [number, number] | null
  bearing_after: number | null
}

interface NavRouteFeature {
  type: 'Feature'
  geometry: { type: 'LineString'; coordinates: [number, number][] }
  properties: {
    source: 'osrm' | 'straight'
    duration_min: number
    distance_km: number
    duration_s: number
    distance_m: number
    steps_available: boolean
    fallback_reason: string | null
    steps: NavStep[]
  }
}

export type NavTarget = { kind: 'hospital'; id: string; name: string; at: LatLng } | { kind: 'patient'; name: string; at: LatLng }

/** A route ready for guidance: the polyline with distances, and each step's position along it. */
export interface NavRoute {
  line: Polyline
  steps: NavStep[]
  /** stepAlong[i] = metres along the line where step i's maneuver happens. */
  stepAlong: number[]
  durationS: number
  distanceM: number
  source: 'osrm' | 'straight'
  fallbackReason: string | null
  /** Wall-clock time the route was computed (for "rerouted" toasts). */
  at: number
}

export async function fetchNavRoute(from: LatLng, target: NavTarget, signal?: AbortSignal): Promise<NavRoute> {
  const query =
    target.kind === 'hospital'
      ? { from_lat: from[0], from_lng: from[1], to: target.id, steps: 1 }
      : { from_lat: from[0], from_lng: from[1], to_lat: target.at[0], to_lng: target.at[1], steps: 1 }
  const f = await request<NavRouteFeature>('GET', '/api/routing/geometry', { query, signal })
  const pts: LatLng[] = f.geometry.coordinates.map(([lng, lat]) => [lat, lng])
  const line = polyline(pts.length > 1 ? pts : [from, target.at])
  const p = f.properties
  // The arrival text names the hospital (backend); for the patient say so instead of "your destination".
  const steps = (p.steps ?? []).map((s) =>
    s.type === 'arrive' && target.kind === 'patient' ? { ...s, instruction: "You have arrived at the patient's location" } : s,
  )
  // Maneuvers in order along the line (forward search keeps a loop-back street from matching too early).
  let seg = 0
  const stepAlong = steps.map((s, i) => {
    if (i === 0) return 0
    if (!s.location) return line.length
    const sn = snap(line, [s.location[1], s.location[0]], seg, 1e9)
    seg = sn.seg
    return sn.along
  })
  return {
    line,
    steps,
    stepAlong,
    durationS: p.duration_s ?? p.duration_min * 60,
    distanceM: p.distance_m ?? (p.distance_km * 1000 || distM(from, target.at)),
    source: p.source,
    fallbackReason: p.fallback_reason ?? (p.source === 'straight' ? 'Road routing unavailable: straight line' : null),
    at: Date.now(),
  }
}
