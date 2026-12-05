// GENERATED COPY of team-tiramisu/frontend/src/lib/geo.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
// Geo helpers for Leaflet (which uses [lat, lng]) vs GeoJSON (which uses [lng, lat]).

import type { Decision, Hospital, StrategyKey } from '../api/types'

export type LatLng = [number, number]
export type LatLngBoundsTuple = [LatLng, LatLng]

/** Saxony-Anhalt bounding box (≈ lat 50.9–53.1, lng 10.5–13.3), used as default map view. */
export const SAXONY_ANHALT_BOUNDS: LatLngBoundsTuple = [
  [50.9, 10.5],
  [53.1, 13.3],
]
export const SAXONY_ANHALT_CENTER: LatLng = [52.0, 11.7]

/** Named demo locations (synthetic incidents only). */
export const PLACES = {
  magdeburg: [52.1205, 11.6276] as LatLng,
  halle: [51.4825, 11.9697] as LatLng,
  salzwedel: [52.8506, 11.1528] as LatLng,
  wernigerode: [51.8352, 10.7857] as LatLng,
  dessau: [51.8386, 12.2458] as LatLng,
  stendal: [52.6056, 11.8586] as LatLng,
}

const R_KM = 6371.0088

/** Great-circle distance in km. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b[0] - a[0])
  const dLng = toRad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function inBounds(p: LatLng, bounds: LatLngBoundsTuple = SAXONY_ANHALT_BOUNDS): boolean {
  return p[0] >= bounds[0][0] && p[0] <= bounds[1][0] && p[1] >= bounds[0][1] && p[1] <= bounds[1][1]
}

/** Parse `"52.12, 11.63"` -> `[52.12, 11.63]`; null if invalid. */
export function parseLatLng(text: string): LatLng | null {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  const lat = Number(m[1])
  const lng = Number(m[2])
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null
}

/** `"52.1205, 11.6276"` (4 decimals ≈ 10 m). */
export function fmtLatLng(p: LatLng | { lat: number; lng: number }, digits = 4): string {
  const [lat, lng] = Array.isArray(p) ? p : [p.lat, p.lng]
  return `${lat.toFixed(digits)}, ${lng.toFixed(digits)}`
}

/** Smallest bounds containing all points (null if empty). Pads by `padDeg` degrees. */
export function boundsOf(points: LatLng[], padDeg = 0): LatLngBoundsTuple | null {
  if (!points.length) return null
  let [minLat, minLng] = points[0]
  let [maxLat, maxLng] = points[0]
  for (const [lat, lng] of points) {
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
    minLng = Math.min(minLng, lng)
    maxLng = Math.max(maxLng, lng)
  }
  return [
    [minLat - padDeg, minLng - padDeg],
    [maxLat + padDeg, maxLng + padDeg],
  ]
}

/** Extract every LineString / MultiLineString of a GeoJSON object as Leaflet polylines (`[lat,lng][]` each). */
export function geoJsonToPolylines(
  g: GeoJSON.FeatureCollection | GeoJSON.Feature | GeoJSON.Geometry | null | undefined,
): LatLng[][] {
  if (!g) return []
  const flip = (c: GeoJSON.Position): LatLng => [c[1], c[0]]
  switch (g.type) {
    case 'FeatureCollection':
      return g.features.flatMap((f) => geoJsonToPolylines(f))
    case 'Feature':
      return geoJsonToPolylines(g.geometry)
    case 'LineString':
      return [g.coordinates.map(flip)]
    case 'MultiLineString':
      return g.coordinates.map((line) => line.map(flip))
    case 'GeometryCollection':
      return g.geometries.flatMap((x) => geoJsonToPolylines(x))
    default:
      return []
  }
}

/** A route to draw on `<MapView routes>`. */
export interface MapRoute {
  id: string
  strategy: StrategyKey
  /** One or more polylines in Leaflet order [lat, lng]. */
  lines: LatLng[][]
  /** Drawn thicker/on top. */
  recommended?: boolean
}

/**
 * Build map routes for both strategies of a `Decision`.
 * Uses `strategy.geometry` (road geometry, when requested with `include_geometry`) and falls back to
 * straight segments incident -> first hospital (-> thrombectomy center for drip-and-ship).
 */
export function routesFromDecision(
  decision: Decision | null | undefined,
  hospitals: Record<string, Hospital>,
  incident: LatLng | null | undefined,
): MapRoute[] {
  if (!decision) return []
  return decision.strategies.map((s) => {
    let lines = geoJsonToPolylines(s.geometry)
    if (!lines.length && incident) {
      const first = hospitals[s.first_hospital_id]
      const tc = hospitals[s.thrombectomy_hospital_id]
      const pts: LatLng[] = [incident]
      if (first) pts.push([first.lat, first.lng])
      if (tc && s.thrombectomy_hospital_id !== s.first_hospital_id) pts.push([tc.lat, tc.lng])
      lines = pts.length > 1 ? [pts] : []
    }
    return { id: s.key, strategy: s.key, lines, recommended: s.key === decision.recommended }
  })
}
