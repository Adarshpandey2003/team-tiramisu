import { Text } from '@astryxdesign/core/Text'
import L from 'leaflet'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents, ZoomControl } from 'react-leaflet'
import type { Hospital } from '../api/types'
import { useColorMode } from '../hooks/useColorMode'
import { useHospitals } from '../hooks/useHospitals'
import { cx, STRATEGY_PLAIN } from '../lib/format'
import { SAXONY_ANHALT_BOUNDS, type LatLng, type LatLngBoundsTuple, type MapRoute } from '../lib/geo'

// ---------- pins (divIcons styled in index.css with theme variables, so they follow light and dark) ----------

const pin = (cls: string, size: number) =>
  L.divIcon({ className: 'tib-marker', iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: `<span class="tib-pin ${cls}"></span>` })

const incidentIcon = pin('tib-pin-incident', 22)
L.Marker.prototype.options.icon = pin('tib-pin-unit', 16) // any plain <Marker> a page adds

const iconCache = new Map<string, L.DivIcon>()

function hospitalIcon(h: Pick<Hospital, 'thrombectomy' | 'stroke_unit'>, highlighted: boolean): L.DivIcon {
  const kind = h.thrombectomy ? 'tc' : h.stroke_unit ? 'su' : 'other'
  const key = `${kind}:${highlighted}`
  let icon = iconCache.get(key)
  if (!icon) {
    icon = pin(`tib-pin-${kind}${highlighted ? ' tib-pin-hl' : ''}`, kind === 'tc' ? 14 : kind === 'su' ? 12 : 8)
    iconCache.set(key, icon)
  }
  return icon
}

// ---------- layers ----------

function HospitalLayer({
  hospitals,
  highlightIds,
  onHospitalClick,
}: {
  hospitals: Hospital[]
  highlightIds?: string[]
  onHospitalClick?: (h: Hospital) => void
}) {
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
              {h.thrombectomy ? ', thrombectomy centre' : h.stroke_unit ? ', stroke unit' : ''}
            </Tooltip>
          </Marker>
        )
      })}
    </>
  )
}

/** Mothership = solid blue, drip-and-ship = dashed grey; the recommended route is thicker and on top. */
function RouteLayer({ routes }: { routes: MapRoute[] }) {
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
              className: mother ? 'tib-route-mother' : 'tib-route-drip',
              color: mother ? '#2563eb' : '#64748b', // fallback only; the class sets the theme colour
              weight: r.recommended ? 5 : 3,
              opacity: r.recommended ? 0.95 : 0.75,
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

function FitBounds({ bounds, panel, insetRight = 0, maxZoom = 11 }: { bounds: LatLngBoundsTuple; panel?: [number, number]; insetRight?: number; maxZoom?: number }) {
  const map = useMap()
  const key = JSON.stringify(bounds)
  const [panelW, panelH] = panel ?? [0, 0]
  useEffect(() => {
    const fit = () => {
      // Beside the corner panel when that leaves most of the map, else below it (a phone).
      const beside = map.getSize().x - panelW > map.getSize().x * 0.45
      map.fitBounds(JSON.parse(key) as LatLngBoundsTuple, {
        paddingTopLeft: [32 + (beside ? panelW : 0), 32 + (beside ? 0 : panelH)],
        paddingBottomRight: [32 + insetRight, 32],
        maxZoom,
      })
    }
    if (map.getSize().x > 0) return void fit()
    // Mounted hidden (no size yet): fit once it is shown, so it does not keep a view fitted to nothing.
    const shown = () => {
      if (map.getSize().x === 0) return
      map.off('resize', shown)
      fit()
    }
    map.on('resize', shown)
    return () => void map.off('resize', shown)
  }, [map, key, panelW, panelH, insetRight, maxZoom])
  return null
}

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

// ---------- base map ----------

// Stadia "Alidade Smooth" (keyless on localhost; CARTO now watermarks keyless requests), light or dark with the app.
// Override with VITE_MAP_TILE_URL(_DARK) / VITE_MAP_TILE_ATTRIBUTION. After a few tile errors: greyscale OSM tiles.
const env = import.meta.env as Record<string, string | undefined>
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const TILE_URL = {
  light: env.VITE_MAP_TILE_URL ?? 'https://tiles.stadiamaps.com/tiles/alidade_smooth/{z}/{x}/{y}{r}.png',
  dark: env.VITE_MAP_TILE_URL_DARK ?? 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png',
}
const TILE_ATTRIBUTION =
  env.VITE_MAP_TILE_ATTRIBUTION ??
  `&copy; <a href="https://stadiamaps.com/">Stadia Maps</a> &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> ${OSM_ATTRIBUTION}`
const FALLBACK_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ERROR_LIMIT = 4

function BaseTiles() {
  const { resolved } = useColorMode()
  const [errors, setErrors] = useState(0)
  return errors >= TILE_ERROR_LIMIT ? (
    <TileLayer
      key={`fallback-${resolved}`}
      url={FALLBACK_TILE_URL}
      attribution={OSM_ATTRIBUTION}
      maxZoom={19}
      className={resolved === 'dark' ? 'tib-tiles-grey-dark' : 'tib-tiles-grey'}
    />
  ) : (
    <TileLayer
      key={resolved}
      url={TILE_URL[resolved]}
      attribution={TILE_ATTRIBUTION}
      maxZoom={20}
      eventHandlers={{ tileerror: () => setErrors((n) => n + 1) }}
    />
  )
}

// ---------- MapView ----------

export interface MapViewProps {
  /** Hospitals to draw; default = all from `useHospitals()`. Pass `[]` to hide. */
  hospitals?: Hospital[]
  /** Hospital ids drawn with a ring (e.g. the recommended target). */
  highlightHospitalIds?: string[]
  onHospitalClick?: (h: Hospital) => void
  /** Red incident pin. Accepts `[lat, lng]` or `{lat, lng}`. */
  incident?: LatLng | { lat: number; lng: number } | null
  incidentLabel?: string
  /** Route polylines (see `routesFromDecision` in lib/geo). */
  routes?: MapRoute[]
  /** Map click gives coordinates (the cursor becomes a crosshair). */
  onClick?: (lat: number, lng: number) => void
  /** Initial view (default Saxony-Anhalt). */
  initialBounds?: LatLngBoundsTuple
  /** Re-fit whenever this value changes (deep compare). */
  fitBounds?: LatLngBoundsTuple | null
  /** Width and height of a panel floating over the top left corner: fitted bounds stay clear of it. */
  fitPanel?: [number, number]
  /** Pixels on the right covered by a floating panel: fitted bounds stay clear of them. */
  fitInsetRight?: number
  /** Closest zoom a fit may go to (default 11, a district). */
  fitMaxZoom?: number
  /** Corner for the zoom buttons (default top left). */
  zoomPosition?: L.ControlPosition
  scrollWheelZoom?: boolean
  /** Accessible description of what the map shows. */
  label?: string
  className?: string
  /** Extra react-leaflet layers (GeoJSON grid, circles, ...). */
  children?: ReactNode
}

/** Map of Saxony-Anhalt with hospitals, the incident pin, strategy routes and a slot for more layers. */
export function MapView({
  hospitals,
  highlightHospitalIds,
  onHospitalClick,
  incident,
  incidentLabel = 'Incident',
  routes,
  onClick,
  initialBounds = SAXONY_ANHALT_BOUNDS,
  fitBounds,
  fitPanel,
  fitInsetRight,
  fitMaxZoom,
  zoomPosition = 'topleft',
  scrollWheelZoom = true,
  label = 'Map of Saxony-Anhalt',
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
    <div role="region" aria-label={label} className={cx('relative isolate h-full min-h-60 w-full overflow-hidden', className)}>
      <MapContainer
        bounds={initialBounds}
        boundsOptions={{ padding: [8, 8] }}
        scrollWheelZoom={scrollWheelZoom}
        className={cx('h-full w-full', onClick && 'cursor-crosshair')}
        attributionControl
        zoomControl={false}
      >
        <ZoomControl position={zoomPosition} />
        <BaseTiles />
        <AutoResize />
        {onClick && <ClickHandler onClick={onClick} />}
        {fitBounds && <FitBounds bounds={fitBounds} panel={fitPanel} insetRight={fitInsetRight} maxZoom={fitMaxZoom} />}
        {routes && routes.length > 0 && <RouteLayer routes={routes} />}
        <HospitalLayer hospitals={list} highlightIds={highlightHospitalIds} onHospitalClick={onHospitalClick} />
        {incidentPos && (
          <Marker position={incidentPos} icon={incidentIcon} zIndexOffset={2000}>
            <Tooltip className="tib-tooltip" direction="top" offset={[0, -12]}>
              {incidentLabel}
            </Tooltip>
          </Marker>
        )}
        {children}
      </MapContainer>
    </div>
  )
}

function Swatch({ kind }: { kind: 'tc' | 'su' | 'mother' | 'drip' | 'incident' }) {
  if (kind === 'mother') return <span aria-hidden className="inline-block w-5 border-t-[3px] border-blue-vivid" />
  if (kind === 'drip') return <span aria-hidden className="inline-block w-5 border-t-2 border-dashed border-gray-vivid" />
  return (
    <span aria-hidden className="inline-flex w-5 justify-center">
      <span className={`tib-pin tib-pin-${kind} scale-75`} />
    </span>
  )
}

/** Map key: a box over the map (inside a `relative` wrapper) or, with `inline`, a row under it. */
export function MapLegend({
  incident = false,
  routes = true,
  inline = false,
  className,
}: {
  incident?: boolean
  routes?: boolean
  /** A row under the map instead of a box over it. */
  inline?: boolean
  className?: string
}) {
  const rows: [Parameters<typeof Swatch>[0]['kind'], string][] = [
    ...(incident ? [['incident', 'Incident'] as [Parameters<typeof Swatch>[0]['kind'], string]] : []),
    ['tc', 'Thrombectomy centre'],
    ['su', 'Stroke unit'],
    ...(routes
      ? ([
          ['mother', STRATEGY_PLAIN.mothership],
          ['drip', STRATEGY_PLAIN.drip_and_ship],
        ] as [Parameters<typeof Swatch>[0]['kind'], string][])
      : []),
  ]
  return (
    <div
      className={cx(
        inline
          ? 'flex flex-wrap gap-x-4 gap-y-1'
          : 'pointer-events-none absolute bottom-6 left-2 z-500 flex flex-col gap-1 rounded-md border border-border bg-surface/95 px-2.5 py-2 shadow-sm',
        className,
      )}
    >
      {rows.map(([kind, text]) => (
        <div key={kind} className="flex items-center gap-2">
          <Swatch kind={kind} />
          <Text type="supporting" size="xsm">
            {text}
          </Text>
        </div>
      ))}
    </div>
  )
}
