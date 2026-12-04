// The crew's drive screen: the map fills the screen, the arrival time sits big on a dark card in the top left corner
// and the destination right under it. To the patient after the alarm; to the hospital once the patient is in.
// The road comes from OSRM; the ambulance is where live GPS puts it or, without GPS, where it should be by now.
import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { ToggleButton } from '@astryxdesign/core/ToggleButton'
import { useQuery } from '@tanstack/react-query'
import L from 'leaflet'
import { Hospital as HospitalIcon, LocateFixed, LocateOff, Lock, MapPin, Phone, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Marker, Tooltip } from 'react-leaflet'
import type { Unit } from '../../api/client'
import type { Case } from '../../api/types'
import { useGps } from '../../hooks/useGps'
import { useHospitalMap } from '../../hooks/useHospitals'
import { useNow } from '../../hooks/useNow'
import { cx, fmtKm, fmtTime, toMs } from '../../lib/format'
import { boundsOf, fmtLatLng, type LatLng, type MapRoute } from '../../lib/geo'
import { ahead, fetchRoad, locate, straight, track, type Road } from '../../lib/route'
import { MapView } from '../MapView'

/** From the alarm until the ambulance is on the road. */
const TURNOUT_MIN = 1
/** The card: w-84 (336 px) and about 270 px tall, 16 px from the edges. A fitted map keeps its points clear of it. */
const CARD: [number, number] = [352, 290]
/** Live GPS routes again once the ambulance is this far off the road, at most this often. */
const OFF_ROAD_KM = 0.15
const REROUTE_MS = 30_000
const GPS_KEY = 'tib.gps'
const GPS_TEXT = {
  off: 'Estimated position',
  waiting: 'Finding your position…',
  denied: 'Location blocked: estimated position',
  unavailable: 'No GPS signal: estimated position',
}
const vehicleIcon = L.divIcon({ className: 'tib-marker', iconSize: [22, 22], iconAnchor: [11, 11], html: '<span class="tib-pin tib-pin-vehicle"></span>' })

/** shortcut: the API records no transport start, so the ETA counts from when this tab first saw the case on
 * transport (sessionStorage); upgrade when the backend sends timestamps.transporting. */
function transportStart(caseId: string): number {
  const key = `tib.transport.${caseId}`
  const saved = Number(sessionStorage.getItem(key))
  if (saved) return saved
  const now = Date.now()
  sessionStorage.setItem(key, String(now))
  return now
}

interface Arrival {
  label: string
  big: string
  unit?: string
  sub?: string
}

function Destination({ icon, title, lines, children }: { icon: typeof MapPin; title: string; lines: string[]; children?: ReactNode }) {
  return (
    <>
      <span className="flex items-start gap-3">
        <span className="pt-1 text-secondary">
          <Icon icon={icon} size="sm" color="inherit" />
        </span>
        <span className="flex min-w-0 flex-col">
          <Text type="large" weight="semibold">
            {title}
          </Text>
          {lines.map((l) => (
            <Text key={l} color="secondary">
              {l}
            </Text>
          ))}
        </span>
      </span>
      {children}
    </>
  )
}

export function DriveView({ c, unit, isHidden = false }: { c: Case; unit: Unit | undefined; isHidden?: boolean }) {
  const now = useNow(1000)
  const hospitals = useHospitalMap()
  const toPatient = c.status === 'new' || c.status === 'dispatched'
  const driving = toPatient || c.status === 'transporting'
  const { lat, lng } = c.location
  const incident = useMemo<LatLng>(() => [lat, lng], [lat, lng])
  const base = useMemo<LatLng | null>(() => (unit ? [unit.base_lat, unit.base_lng] : null), [unit])
  const targetId = c.prealert_hospital_id ?? c.target_hospital_id ?? c.decision?.recommended_hospital_id ?? null
  const target = targetId ? hospitals[targetId] : undefined
  const hospitalAt = useMemo<LatLng | null>(() => (target ? [target.lat, target.lng] : null), [target])
  // The leg: station to patient, then scene to hospital.
  const leg = toPatient ? 'patient' : 'hospital'
  const [start, end] = toPatient ? [base, incident] : [incident, hospitalAt]

  const [gpsOn, setGpsOn] = useState(() => localStorage.getItem(GPS_KEY) === 'on')
  const gps = useGps(gpsOn && driving)
  const live = gps.state === 'live' ? gps.pos : null
  // Live GPS routes from a fix: the first of the leg, then a new one whenever the ambulance has left the road.
  const [fix, setFix] = useState<{ pos: LatLng; at: number; leg: string } | null>(null)
  const anchor = live && fix?.leg === leg ? fix : null
  const from = live ? (anchor?.pos ?? live) : start

  const road = useQuery<Road>({
    queryKey: ['road', leg, from, end],
    enabled: !!from && !!end,
    staleTime: Infinity,
    retry: false,
    // While a new fix routes, keep drawing the old road of the same leg rather than flashing a straight line.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === leg ? prev : undefined),
    queryFn: ({ signal }) => fetchRoad(from!, end!, signal),
  })
  const route = useMemo(() => (from && end ? (road.data ?? straight(from, end)) : null), [road.data, from, end])
  const t = useMemo(() => route && track(route.line), [route])

  // How much of the road lies behind: by GPS, else by the time since the ambulance left.
  const leftAt = toPatient ? toMs(c.timestamps.dispatched ?? c.timestamps.call) + TURNOUT_MIN * 60_000 : c.status === 'transporting' ? transportStart(c.id) : null
  const onRoad = live && t ? locate(t, live) : null
  const done = !route || !t || !driving ? 0 : onRoad ? onRoad.km / (t.km || 1) : Math.min(1, Math.max(0, (now - (leftAt ?? now)) / (route.min * 60_000 || 1)))
  // Set during render (React's "adjust state on change" pattern); the guards let it settle after one pass.
  if (live && (!anchor || (onRoad && onRoad.offKm > OFF_ROAD_KM && now - anchor.at > REROUTE_MS && !road.isFetching))) setFix({ pos: live, at: now, leg })

  const rest = t && driving ? ahead(t, t.km * done) : (t?.line ?? null)
  const vehicle = driving ? (live ?? rest?.[0] ?? null) : null
  const routes: MapRoute[] = rest && rest.length > 1 ? [{ id: 'road', strategy: 'mothership', recommended: true, lines: [rest] }] : []
  const fit = useMemo(() => boundsOf(route?.line ?? [incident], 0.005), [route, incident])

  const countdown = (at: number | null): Arrival => {
    if (at === null) return { label: 'ETA', big: '–' }
    const left = Math.ceil((at - now) / 60_000)
    const km = t ? t.km * (1 - done) : 0
    return left > 0
      ? { label: 'ETA', big: String(left), unit: 'min', sub: `at ${fmtTime(at)}${km > 0.05 ? ` · ${fmtKm(km)}` : ''}` }
      : { label: 'ETA', big: 'Now', sub: `due ${fmtTime(at)}` }
  }
  const arrival: Arrival = driving
    ? countdown(!route ? null : live ? now + route.min * (1 - done) * 60_000 : leftAt === null ? null : leftAt + route.min * 60_000)
    : c.status === 'on_scene'
      ? route && t
        ? { label: 'Drive time', big: String(Math.round(route.min)), unit: 'min', sub: `at ${fmtTime(now + route.min * 60_000)} if you leave now · ${fmtKm(t.km)}` }
        : { label: 'Drive time', big: '–' }
      : { label: 'Arrived', big: fmtTime(c.timestamps.arrived) }

  const toggleGps = (on: boolean) => {
    localStorage.setItem(GPS_KEY, on ? 'on' : 'off')
    setGpsOn(on)
  }
  const place = c.address_text?.trim() || c.location.text?.trim() || fmtLatLng(incident)
  const [street, ...more] = place.split(',').map((s) => s.trim())

  return (
    <div className={cx('relative min-h-0 flex-1', isHidden && 'hidden')}>
      <MapView
        label={toPatient ? `The patient at ${place}` : `The route to ${target?.name ?? 'the hospital'}`}
        incident={incident}
        incidentLabel={toPatient ? 'Patient' : 'Scene'}
        hospitals={!toPatient && target ? [target] : []}
        highlightHospitalIds={!toPatient && target ? [target.id] : []}
        routes={routes}
        fitBounds={fit}
        fitPanel={CARD}
        fitMaxZoom={toPatient ? 15 : 13}
        zoomPosition="topright"
      >
        {vehicle && (
          <Marker position={vehicle} icon={vehicleIcon} zIndexOffset={3000}>
            <Tooltip className="tib-tooltip" direction="top" offset={[0, -12]}>
              {unit?.name ?? 'Ambulance'}, {live ? 'live GPS' : 'estimated position'}
            </Tooltip>
          </Marker>
        )}
      </MapView>

      <section aria-label="Arrival" className="absolute top-4 left-4 z-10 w-84 overflow-hidden rounded-xl border border-border shadow-lg">
        <div className="flex flex-col gap-1 bg-accent-bg px-5 pt-4 pb-5 text-on-accent">
          <Text type="label" color="inherit">
            {arrival.label}
          </Text>
          <span className="flex items-baseline gap-2">
            <Text type="display-1" color="inherit" hasTabularNumbers>
              {arrival.big}
            </Text>
            {arrival.unit && (
              <Text type="large" weight="semibold" color="inherit">
                {arrival.unit}
              </Text>
            )}
          </span>
          {arrival.sub && (
            <Text color="inherit" hasTabularNumbers className="opacity-75">
              {arrival.sub}
            </Text>
          )}
        </div>
        <div className="flex flex-col gap-3 bg-surface px-5 py-4">
          {toPatient ? (
            <Destination icon={MapPin} title={street} lines={more.length ? [more.join(', ')] : []}>
              {c.callback_number && (
                <span className="flex items-center gap-3 text-secondary">
                  <Icon icon={Phone} size="sm" color="inherit" />
                  <Text color="secondary" hasTabularNumbers>
                    {c.callback_number}
                  </Text>
                </span>
              )}
            </Destination>
          ) : (
            <Destination
              icon={HospitalIcon}
              title={target?.name ?? targetId ?? 'No hospital chosen yet'}
              lines={[
                ...(target ? [`${target.thrombectomy ? 'Thrombectomy centre' : 'Stroke unit'}, ${target.city}`] : []),
                ...(c.decision?.recommended_transport_mode === 'air' ? ['🚁 Helicopter recommended for this leg'] : []),
              ]}
            >
              {c.timestamps.prealert ? (
                <span className="inline-flex w-fit items-center gap-2 rounded-md bg-success-muted px-2.5 py-1.5 text-on-success-muted">
                  <Icon icon={Lock} size="sm" color="inherit" />
                  <Text weight="medium" color="inherit">
                    Pre-alert sent {fmtTime(c.timestamps.prealert)}
                  </Text>
                </span>
              ) : (
                <span className="inline-flex w-fit items-center gap-2 rounded-md bg-warning-muted px-2.5 py-1.5 text-on-warning-muted">
                  <Icon icon={TriangleAlert} size="sm" color="inherit" />
                  <Text weight="medium" color="inherit">
                    No pre-alert sent yet
                  </Text>
                </span>
              )}
            </Destination>
          )}
        </div>
      </section>

      <span className="absolute bottom-4 left-4 z-10 flex flex-col items-start gap-2">
        {route?.source === 'straight' && (
          <span className="rounded-md border border-border bg-surface/95 px-2 py-1">
            <Text type="supporting" color="secondary">
              {road.isFetching ? 'Loading the road route' : 'Straight line: road route unavailable'}
            </Text>
          </span>
        )}
        {driving && (
          <span className="flex items-center gap-2 rounded-lg border border-border bg-surface py-1 pr-3 pl-1 shadow-md">
            <ToggleButton label="Live GPS" isPressed={gpsOn} onPressedChange={toggleGps} icon={<Icon icon={LocateOff} />} pressedIcon={<Icon icon={LocateFixed} />} />
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {gps.state === 'live' ? `Accurate to ${Math.round(gps.accuracyM)} m` : GPS_TEXT[gps.state]}
            </Text>
          </span>
        )}
      </span>
    </div>
  )
}
