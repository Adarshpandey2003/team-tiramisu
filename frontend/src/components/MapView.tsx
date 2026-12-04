import L from 'leaflet'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import type { Hospital } from '../api/types'
import { useHospitals } from '../hooks/useHospitals'
import { cx } from '../lib/format'
import { SAXONY_ANHALT_BOUNDS, type LatLng, type LatLngBoundsTuple, type MapRoute } from '../lib/geo'

// ---------- icons (divIcons: no broken default PNG markers with bundlers) ----------

const incidentIcon = L.divIcon({
  className: 'tib-marker',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: `<span style="position:relative;display:block;width:22px;height:22px">
    <span class="tib-pulse" style="position:absolute;inset:0;border-radius:9999px;background:#DC2626"></span>
    <span style="position:absolute;inset:3px;border-radius:9999px;background:#DC2626;border:3px solid #fff;box-shadow:0 0 0 1px #DC2626"></span>
  </span>`,
})

/** Neutral default for any plain `<Marker>` a page adds without an icon. */
const defaultIcon = L.divIcon({
  className: 'tib-marker',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
  html: '<span style="display:block;width:14px;height:14px;border-radius:9999px;background:#0F172A;border:2px solid #fff;box-shadow:0 0 0 1px #0F172A"></span>',
})
L.Marker.prototype.options.icon = defaultIcon

const iconCache = new Map<string, L.DivIcon>()

/** Thrombectomy center = blue square, stroke unit = white circle with dark border, other = small grey dot. */
export function hospitalIcon(h: Pick<Hospital, 'thrombectomy' | 'stroke_unit'>, highlighted = false): L.DivIcon {
  const kind = h.thrombectomy ? 'tc' : h.stroke_unit ? 'su' : 'other'
  const key = `${kind}:${highlighted}`
  const cached = iconCache.get(key)
  if (cached) return cached
  const ring = highlighted ? 'box-shadow:0 0 0 3px #fff,0 0 0 5px #2563EB;' : ''
  const size = kind === 'tc' ? 14 : kind === 'su' ? 12 : 8
  const shape =
    kind === 'tc'
      ? `background:#2563EB;border:2px solid #fff;outline:1px solid #2563EB;border-radius:2px;${ring}`
      : kind === 'su'
        ? `background:#fff;border:2px solid #0F172A;border-radius:9999px;${ring}`
        : `background:#94A3B8;border:1px solid #fff;border-radius:9999px;${ring}`
  const icon = L.divIcon({
    className: 'tib-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<span style="display:block;box-sizing:border-box;width:${size}px;height:${size}px;${shape}"></span>`,
  })
  iconCache.set(key, icon)
  return icon
}

// ---------- layers (usable as children of <MapView>) ----------

export interface HospitalLayerProps {
  hospitals: Hospital[]
  highlightIds?: string[]
  onHospitalClick?: (h: Hospital) => void
}

export function HospitalLayer({ hospitals, highlightIds, onHospitalClick }: HospitalLayerProps) {
  return (
    <>
      {hospitals.map((h) => {
        const hl = highlightIds?.includes(h.id) ?? false
        return (
          <Marker
            key={h.id}
            position={[h.lat, h.lng]}
            icon={hospitalIcon(h, hl)}
            zIndexOffset={hl ? 1000 : h.thrombectomy ? 500 : 0}
            eventHandlers={onHospitalClick ? { click: () => onHospitalClick(h) } : undefined}
          >
            <Tooltip className="tib-tooltip" direction="top" offset={[0, -8]}>
              {h.name}
              {h.thrombectomy ? ' · Thrombectomy' : h.stroke_unit ? ' · Stroke unit' : ''}
            </Tooltip>
          </Marker>
        )
      })}
    </>
  )
}

export function IncidentMarker({ position, label = 'Incident' }: { position: LatLng; label?: string }) {
  return (
    <Marker position={position} icon={incidentIcon} zIndexOffset={2000}>
      <Tooltip className="tib-tooltip" direction="top" offset={[0, -10]}>
        {label}
      </Tooltip>
    </Marker>
  )
}

/** Drip-and-ship = dashed slate, mothership = solid blue; recommended route drawn thicker and on top. */
export function RouteLayer({ routes }: { routes: MapRoute[] }) {
  const ordered = [...routes].sort((a, b) => Number(!!a.recommended) - Number(!!b.recommended))
  return (
    <>
      {ordered.map((r) => {
        const mother = r.strategy === 'mothership'
        return (
          <Polyline
            key={`${r.id}:${r.recommended ? 1 : 0}`}
            positions={r.lines}
            pathOptions={{
              color: mother ? '#2563EB' : '#64748B',
              weight: r.recommended ? 5 : 3,
              opacity: r.recommended ? 0.95 : 0.7,
              dashArray: mother ? undefined : '8 7',
              lineCap: 'round',
            }}
          />
        )
      })}
    </>
  )
}

function ClickHandler({ onClick }: { onClick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onClick(e.latlng.lat, e.latlng.lng) })
  return null
}

function FitBounds({ bounds, padding }: { bounds: LatLngBoundsTuple; padding: L.PointTuple }) {
  const map = useMap()
  const key = JSON.stringify(bounds)
  const [px, py] = padding
  useEffect(() => {
    map.fitBounds(JSON.parse(key) as LatLngBoundsTuple, { padding: [px, py], maxZoom: 11 })
  }, [map, key, px, py])
  return null
}

const toPadding = (p: number | L.PointTuple | undefined, fallback: L.PointTuple): L.PointTuple =>
  p === undefined ? fallback : typeof p === 'number' ? [p, p] : p

/** Keeps tiles correct when the container is resized by flex/grid layouts. */
function AutoResize() {
  const map = useMap()
  useEffect(() => {
    const el = map.getContainer()
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => ro.disconnect()
  }, [map])
  return null
}

// ---------- MapView ----------

export interface MapViewProps {
  /** Hospitals to draw; default = all from `useHospitals()`. Pass `[]` to hide. */
  hospitals?: Hospital[]
  /** Hospital ids drawn with a blue ring (e.g. recommended target). */
  highlightHospitalIds?: string[]
  onHospitalClick?: (h: Hospital) => void
  /** Red pulsing incident pin. Accepts `[lat, lng]` or `{lat, lng}`. */
  incident?: LatLng | { lat: number; lng: number } | null
  incidentLabel?: string
  /** Route polylines (see `routesFromDecision` in lib/geo). */
  routes?: MapRoute[]
  /** Map click → coordinates (cursor becomes a crosshair). */
  onClick?: (lat: number, lng: number) => void
  /** Initial view (default Saxony-Anhalt). */
  initialBounds?: LatLngBoundsTuple
  /** Re-fit whenever this value changes (deep compare). */
  fitBounds?: LatLngBoundsTuple | null
  /**
   * Pixel padding `[x, y]` (or one number for both) used when fitting `initialBounds` and `fitBounds`.
   * Defaults: 8 px for the initial view, 32 px for `fitBounds`. Use `0`–`4` for small map cards.
   */
  fitPadding?: number | [number, number]
  scrollWheelZoom?: boolean
  className?: string
  /** Extra react-leaflet layers (GeoJSON heatmap, Circles, ...). */
  children?: ReactNode
}

// Light basemap. CARTO Positron now watermarks keyless requests ("API KEY REQUIRED"), so the default is
// Stadia "Alidade Smooth" (same Positron look, keyless on localhost). Override with VITE_MAP_TILE_URL /
// VITE_MAP_TILE_ATTRIBUTION. If tiles fail to load we fall back to standard OSM tiles rendered in greyscale.
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const TILE_URL =
  (import.meta.env.VITE_MAP_TILE_URL as string | undefined) ??
  'https://tiles.stadiamaps.com/tiles/alidade_smooth/{z}/{x}/{y}{r}.png'
const TILE_ATTRIBUTION =
  (import.meta.env.VITE_MAP_TILE_ATTRIBUTION as string | undefined) ??
  `&copy; <a href="https://stadiamaps.com/">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> ${OSM_ATTRIBUTION}`
const FALLBACK_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ERROR_LIMIT = 4

function BaseTiles() {
  const [errors, setErrors] = useState(0)
  const fallback = errors >= TILE_ERROR_LIMIT
  return fallback ? (
    <TileLayer key="fallback" url={FALLBACK_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={19} className="tib-tiles-grey" />
  ) : (
    <TileLayer
      key="primary"
      url={TILE_URL}
      attribution={TILE_ATTRIBUTION}
      maxZoom={20}
      eventHandlers={{ tileerror: () => setErrors((n) => n + 1) }}
    />
  )
}

/** Light Positron-style map (Stadia Alidade Smooth; CARTO now needs a key) of Saxony-Anhalt with hospitals, incident pin, strategy routes and a children slot. */
export function MapView({
  hospitals,
  highlightHospitalIds,
  onHospitalClick,
  incident,
  incidentLabel,
  routes,
  onClick,
  initialBounds = SAXONY_ANHALT_BOUNDS,
  fitBounds,
  fitPadding,
  scrollWheelZoom = true,
  className,
  children,
}: MapViewProps) {
  const { data: fetched } = useHospitals()
  const list = hospitals ?? fetched ?? []
  const incidentPos = useMemo<LatLng | null>(() => {
    if (!incident) return null
    return Array.isArray(incident) ? incident : [incident.lat, incident.lng]
  }, [incident])

  return (
    <div className={cx('relative isolate h-full min-h-60 w-full overflow-hidden rounded-card border border-line', className)}>
      <MapContainer
        bounds={initialBounds}
        boundsOptions={{ padding: toPadding(fitPadding, [8, 8]) }}
        // fractional zoom so the whole state fits tightly in small cards (tiles are scaled in between)
        zoomSnap={0.25}
        zoomDelta={0.5}
        wheelPxPerZoomLevel={120}
        scrollWheelZoom={scrollWheelZoom}
        className={cx('h-full w-full', onClick && 'cursor-crosshair')}
        attributionControl
      >
        <BaseTiles />
        <AutoResize />
        {onClick && <ClickHandler onClick={onClick} />}
        {fitBounds && <FitBounds bounds={fitBounds} padding={toPadding(fitPadding, [32, 32])} />}
        {routes && routes.length > 0 && <RouteLayer routes={routes} />}
        <HospitalLayer hospitals={list} highlightIds={highlightHospitalIds} onHospitalClick={onHospitalClick} />
        {incidentPos && <IncidentMarker position={incidentPos} label={incidentLabel} />}
        {children}
      </MapContainer>
    </div>
  )
}

/** Small legend overlay for maps (absolute, bottom-left). Place inside a `relative` wrapper next to MapView. */
export function MapLegend({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        'pointer-events-none absolute bottom-7 left-3 z-500 rounded-card border border-line bg-canvas/95 px-3 py-2 font-mono text-[11px] text-ink-soft',
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span className="inline-block size-3 rounded-xs border-2 border-white bg-primary outline-1 outline-primary" />
        Thrombectomy center
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="inline-block size-3 rounded-full border-2 border-ink bg-white" />
        Stroke unit
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="inline-block w-4 border-t-[3px] border-mother" />
        Mothership
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="inline-block w-4 border-t-2 border-dashed border-drip" />
        Drip-and-ship
      </div>
    </div>
  )
}
