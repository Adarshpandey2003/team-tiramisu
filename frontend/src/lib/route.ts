// Road routes for the crew's map: OSRM's route service called from the browser, and where a vehicle is along a road.
import { haversineKm, type LatLng } from './geo.ts'

/** Same as the backend's map lines: the public OSRM demo server (synthetic demo places only) unless VITE_ROUTING_URL names your own. */
const ROUTER = (import.meta.env as Record<string, string | undefined> | undefined)?.VITE_ROUTING_URL ?? 'https://router.project-osrm.org'
const KM_PER_DEG = (6371.0088 * Math.PI) / 180

export interface Road {
  /** Start to end, in Leaflet order [lat, lng]. */
  line: LatLng[]
  /** Drive minutes for the whole line. */
  min: number
  source: 'osrm' | 'straight'
}

/** Drive minutes as the routing engine estimates them without roads: 1.3 × the straight line at 70 km/h. */
export const estimateMin = (km: number) => (km * 1.3 * 60) / 70

/** No road route: a straight line and the engine's estimate. */
export const straight = (from: LatLng, to: LatLng): Road => ({ line: [from, to], min: estimateMin(haversineKm(from, to)), source: 'straight' })

const isPosition = (p: unknown): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])

export async function fetchRoad(from: LatLng, to: LatLng, signal?: AbortSignal): Promise<Road> {
  const at = ([lat, lng]: LatLng) => `${lng.toFixed(5)},${lat.toFixed(5)}`
  const res = await fetch(`${ROUTER}/route/v1/driving/${at(from)};${at(to)}?overview=full&geometries=geojson`, { signal })
  if (!res.ok) throw new Error(`Routing server answered ${res.status}`)
  const body = (await res.json()) as { routes?: { geometry?: { coordinates?: unknown }; duration?: unknown }[] }
  const route = body.routes?.[0]
  const coords = route?.geometry?.coordinates
  if (!Array.isArray(coords) || coords.length < 2 || !coords.every(isPosition) || !Number.isFinite(route?.duration)) throw new Error('No road route')
  return { line: coords.map(([lng, lat]) => [lat, lng]), min: Number(route?.duration) / 60, source: 'osrm' }
}

/** A line with the km along it at every point, measured flat around its start (well under 1 % off across the region). */
export interface Track {
  line: LatLng[]
  at: number[]
  km: number
  flat: (p: LatLng) => [number, number]
}

export function track(line: LatLng[]): Track {
  const kx = Math.cos(((line[0]?.[0] ?? 0) * Math.PI) / 180) * KM_PER_DEG
  const flat = ([lat, lng]: LatLng): [number, number] => [lng * kx, lat * KM_PER_DEG]
  const at = [0]
  for (let i = 1; i < line.length; i++) {
    const [[ax, ay], [bx, by]] = [flat(line[i - 1]), flat(line[i])]
    at.push(at[i - 1] + Math.hypot(bx - ax, by - ay))
  }
  return { line, at, km: at[at.length - 1], flat }
}

/** The point of the line nearest to `p`: how far along the line it lies and how far `p` is off it, in km. */
export function locate({ line, at, flat }: Track, p: LatLng): { km: number; offKm: number } {
  const [px, py] = flat(p)
  let best = { km: 0, offKm: Infinity }
  for (let i = 0; i + 1 < line.length; i++) {
    const [[ax, ay], [bx, by]] = [flat(line[i]), flat(line[i + 1])]
    const [dx, dy] = [bx - ax, by - ay]
    const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)))
    const off = Math.hypot(ax + t * dx - px, ay + t * dy - py)
    if (off < best.offKm) best = { km: at[i] + t * (at[i + 1] - at[i]), offKm: off }
  }
  return best
}

/** The rest of the line from `km` along it; its first point is where the vehicle is. */
export function ahead({ line, at, km: total }: Track, km: number): LatLng[] {
  if (km <= 0) return line
  if (km >= total) return [line[line.length - 1]]
  let i = 0
  while (at[i + 1] <= km) i++
  const t = (km - at[i]) / (at[i + 1] - at[i])
  const [a, b] = [line[i], line[i + 1]]
  return [[a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], ...line.slice(i + 1)]
}
