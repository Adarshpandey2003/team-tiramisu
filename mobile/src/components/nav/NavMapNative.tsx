// The navigation map of the development build: MapLibre Native with OpenFreeMap's free vector style ("liberty"),
// a 3D camera tilted to ~55° whose bearing follows the ambulance's course, eased linearly between the 1 Hz fixes.
// In follow mode the ambulance arrow is a plain view at the camera's focus point (the camera keeps the ambulance
// exactly there, so it never jitters); after a pan it becomes a map marker. Only rendered when loadMapLibre() found
// the native module (never in Expo Go).
import type { CameraRef } from '@maplibre/maplibre-react-native'
import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import type { MapLibreModule } from '../../native/optional'
import type { LatLng } from '../../shared/lib/geo'
import { useTheme } from '../../theme/tokens'
import type { NavMapProps } from './navMapTypes'

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty'
const PITCH = 55
const FOLLOW_ZOOM = 17

const lngLat = (p: LatLng): [number, number] => [p[1], p[0]]
/** A drawable line, or null when fewer than two distinct valid points remain (e.g. the "already driven" part at the
 * very start of a drive): MapLibre rejects such LineStrings, so the source is simply not mounted. */
const line = (pts: LatLng[]): GeoJSON.Feature<GeoJSON.LineString> | null => {
  const coords: [number, number][] = []
  for (const p of pts) {
    if (!p) continue
    const q = lngLat(p)
    const last = coords[coords.length - 1]
    if (Number.isFinite(q[0]) && Number.isFinite(q[1]) && (!last || last[0] !== q[0] || last[1] !== q[1])) coords.push(q)
  }
  return coords.length < 2 ? null : { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }
}

function Arrow({ color, rotate }: { color: string; rotate: number }) {
  // A simple navigation chevron from views (no SVG needed): white disc, coloured triangle-ish arrow.
  return (
    <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center', elevation: 6, transform: [{ rotate: `${rotate}deg` }] }}>
      <View style={{ width: 0, height: 0, borderLeftWidth: 12, borderRightWidth: 12, borderBottomWidth: 26, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: color, marginTop: -4 }} />
    </View>
  )
}

export function NavMapNative({ ml, route, dest, vehicle, split, follow, onUserPan, insets, overviewTick }: NavMapProps & { ml: MapLibreModule }) {
  const { Map, Camera, GeoJSONSource, Layer, Marker } = ml
  const { c } = useTheme()
  const cam = useRef<CameraRef>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [mapBearing, setMapBearing] = useState(0)

  // The ambulance sits in the lower part of the free space between the overlays.
  const free = Math.max(120, size.h - insets.top - insets.bottom)
  const anchorY = Math.min(size.h - insets.bottom - Math.max(80, free * 0.22), insets.top + free * 0.78)
  const padTop = Math.max(0, 2 * anchorY - size.h + insets.bottom)

  const ahead = useMemo(() => (split ? line([split.at, ...route.slice(split.seg + 1)]) : line(route)), [route, split])
  const done = useMemo(() => (split ? line([...route.slice(0, split.seg + 1), split.at]) : line([])), [route, split])

  useEffect(() => {
    if (!follow || !vehicle || !size.h) return
    cam.current?.easeTo({
      center: lngLat(vehicle.at),
      bearing: vehicle.heading,
      pitch: PITCH,
      zoom: FOLLOW_ZOOM,
      padding: { top: padTop, bottom: insets.bottom, left: 0, right: 0 },
      duration: vehicle.jump ? 0 : 1000,
      easing: 'linear',
    })
  }, [follow, vehicle, padTop, insets.bottom, size.h])

  const fitRoute = () => {
    if (route.length < 2) return
    let [w, s, e, n] = [180, 90, -180, -90]
    for (const [lat, lng] of route) {
      w = Math.min(w, lng)
      e = Math.max(e, lng)
      s = Math.min(s, lat)
      n = Math.max(n, lat)
    }
    cam.current?.fitBounds([w, s, e, n], { padding: { top: insets.top + 24, bottom: insets.bottom + 24, left: 24, right: 24 }, bearing: 0, pitch: 0, duration: 800 })
  }
  useEffect(() => {
    if (overviewTick) fitRoute()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overviewTick])
  useEffect(() => {
    if (!vehicle && route.length > 1) fitRoute()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, size.h])

  return (
    <View style={{ flex: 1, backgroundColor: c.muted }} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <Map
        style={{ flex: 1 }}
        mapStyle={STYLE_URL}
        logo={false}
        compass={false}
        attribution
        attributionPosition={{ bottom: insets.bottom + 4, left: 8 }}
        onRegionWillChange={(e) => {
          if (e.nativeEvent.userInteraction) onUserPan()
        }}
        onRegionDidChange={(e) => setMapBearing(e.nativeEvent.bearing)}
      >
        <Camera ref={cam} initialViewState={{ center: lngLat(dest.at), zoom: 12 }} />
        {/* Only mount a line source with a valid line: MapLibre logs an error for LineStrings with < 2 points. */}
        {done ? (
          <GeoJSONSource id="nav-done" data={done}>
            <Layer type="line" id="nav-done-line" paint={{ 'line-color': c.grayVivid, 'line-width': 8, 'line-opacity': 0.85 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          </GeoJSONSource>
        ) : null}
        {ahead ? (
          <GeoJSONSource id="nav-ahead" data={ahead}>
            <Layer type="line" id="nav-ahead-casing" paint={{ 'line-color': '#ffffff', 'line-width': 13 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
            <Layer type="line" id="nav-ahead-line" paint={{ 'line-color': c.info, 'line-width': 9 }} layout={{ 'line-cap': 'round', 'line-join': 'round' }} />
          </GeoJSONSource>
        ) : null}
        <Marker id="nav-dest" lngLat={lngLat(dest.at)} anchor="center">
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: dest.kind === 'hospital' ? 6 : 14,
              backgroundColor: dest.kind === 'hospital' ? c.info : c.error,
              borderWidth: 4,
              borderColor: '#ffffff',
            }}
          />
        </Marker>
        {vehicle && !follow ? (
          <Marker id="nav-vehicle" lngLat={lngLat(vehicle.at)} anchor="center">
            <Arrow color={c.info} rotate={vehicle.heading - mapBearing} />
          </Marker>
        ) : null}
      </Map>
      {vehicle && follow && size.h > 0 && (
        <View pointerEvents="none" style={{ position: 'absolute', left: size.w / 2 - 22, top: anchorY - 22 }}>
          <Arrow color={c.info} rotate={0} />
        </View>
      )}
    </View>
  )
}
