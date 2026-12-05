// Props shared by the two navigation maps: NavMapWeb (Leaflet in a WebView, Expo Go) and NavMapNative (MapLibre,
// 3D tilted camera, dev build only).
import type { LatLng } from '../../shared/lib/geo'

export interface NavMapProps {
  /** The route polyline ([lat, lng]); empty until the first route arrives. */
  route: LatLng[]
  dest: { at: LatLng; kind: 'hospital' | 'patient' }
  /** The (real or simulated) ambulance: position + course in degrees. `jump` = no animation (new route / start). */
  vehicle: { at: LatLng; heading: number; jump?: boolean } | null
  /** Where the ambulance is on the route: traveled part (before) is greyed. */
  split: { seg: number; at: LatLng } | null
  /** Camera follows the ambulance, heading-up. */
  follow: boolean
  /** The crew dragged the map: leave follow mode (shows "Re-centre"). */
  onUserPan: () => void
  /** Screen space covered by the guidance overlays (px), so the camera keeps the ambulance in the free part. */
  insets: { top: number; bottom: number }
  /** Increment to show the whole route. */
  overviewTick: number
}
