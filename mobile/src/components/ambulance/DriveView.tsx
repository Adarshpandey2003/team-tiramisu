// RN rebuild of team-tiramisu/frontend/src/components/ambulance/DriveView.tsx: the map fills the screen, the arrival
// time sits big on a dark card, the destination under it. To the patient after the alarm; to the hospital once the
// patient is in. Differences from the web: no live GPS (no location permission); the hospital leg's road comes from
// the backend (GET /api/routing/geometry, OSRM or straight), the station-to-patient leg is a straight-line estimate.
import { useQuery } from '@tanstack/react-query'
import { Hospital as HospitalIcon, Lock, MapPin, Phone, TriangleAlert, type LucideIcon } from 'lucide-react-native'
import { useMemo, type ReactNode } from 'react'
import { View } from 'react-native'
import { getGeometry, type Unit } from '../../shared/api/client'
import type { Case } from '../../shared/api/types'
import { useHospitalMap } from '../../shared/hooks/useHospitals'
import { useNow } from '../../shared/hooks/useNow'
import { fmtKm, fmtTime, toMs } from '../../shared/lib/format'
import { fmtLatLng, geoJsonToPolylines, haversineKm, type LatLng } from '../../shared/lib/geo'
import { RADIUS, useTheme } from '../../theme/tokens'
import { Text } from '../../ui/Text'
import { MapView, type MapData, type MapPin as Pin } from '../map/MapView'

/** From the alarm until the ambulance is on the road. */
const TURNOUT_MIN = 1
/** Drive minutes as the routing engine estimates them without roads: 1.3 × the straight line at 70 km/h (web lib/route.ts). */
const estimateMin = (km: number) => (km * 1.3 * 60) / 70

/** shortcut (as on the web): the API records no transport start, so the ETA counts from when this app first saw the
 * case on transport. Memory only. */
const transportStarts = new Map<string, number>()
function transportStart(caseId: string): number {
  const saved = transportStarts.get(caseId)
  if (saved) return saved
  const now = Date.now()
  transportStarts.set(caseId, now)
  return now
}

interface Arrival {
  label: string
  big: string
  unit?: string
  sub?: string
}

function Destination({ icon: I, title, lines, children }: { icon: LucideIcon; title: string; lines: string[]; children?: ReactNode }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <View style={{ paddingTop: 3 }}>
          <I size={18} color={c.textSecondary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text type="large" weight="semibold">
            {title}
          </Text>
          {lines.map((l) => (
            <Text key={l} color="secondary">
              {l}
            </Text>
          ))}
        </View>
      </View>
      {children}
    </View>
  )
}

export function DriveView({ c, unit }: { c: Case; unit: Unit | undefined }) {
  const { c: col } = useTheme()
  const now = useNow(1000)
  const hospitals = useHospitalMap()
  const toPatient = c.status === 'new' || c.status === 'dispatched'
  const driving = toPatient || c.status === 'transporting'
  const { lat, lng } = c.location
  const incident = useMemo<LatLng>(() => [lat, lng], [lat, lng])
  const base = useMemo<LatLng | null>(() => (unit ? [unit.base_lat, unit.base_lng] : null), [unit])
  const targetId = c.prealert_hospital_id ?? c.target_hospital_id ?? c.decision?.recommended_hospital_id ?? null
  const target = targetId ? hospitals[targetId] : undefined

  const road = useQuery({
    queryKey: ['road', c.id, lat, lng, targetId],
    enabled: !toPatient && !!targetId,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) => getGeometry({ from_lat: lat, from_lng: lng, to: targetId! }, signal),
  })

  // The leg: station to patient (straight estimate), then scene to hospital (backend road, else straight).
  const route = useMemo((): { line: LatLng[]; min: number; km: number; source: 'osrm' | 'straight' } | null => {
    if (toPatient) {
      if (!base) return null
      const km = haversineKm(base, incident)
      return { line: [base, incident], min: estimateMin(km), km, source: 'straight' }
    }
    if (!target) return null
    const end: LatLng = [target.lat, target.lng]
    const f = road.data
    const line = f ? geoJsonToPolylines(f)[0] : undefined
    if (f && line && line.length > 1) return { line, min: f.properties.duration_min, km: f.properties.distance_km, source: f.properties.source }
    const km = haversineKm(incident, end)
    return { line: [incident, end], min: estimateMin(km), km, source: 'straight' }
  }, [toPatient, base, incident, target, road.data])

  const leftAt = toPatient ? toMs(c.timestamps.dispatched ?? c.timestamps.call) + TURNOUT_MIN * 60_000 : c.status === 'transporting' ? transportStart(c.id) : null
  const done = !route || !driving ? 0 : Math.min(1, Math.max(0, (now - (leftAt ?? now)) / (route.min * 60_000 || 1)))

  const countdown = (at: number | null): Arrival => {
    if (at === null) return { label: 'ETA', big: '–' }
    const left = Math.ceil((at - now) / 60_000)
    const km = route ? route.km * (1 - done) : 0
    return left > 0 ? { label: 'ETA', big: String(left), unit: 'min', sub: `at ${fmtTime(at)}${km > 0.05 ? ` · ${fmtKm(km)}` : ''}` } : { label: 'ETA', big: 'Now', sub: `due ${fmtTime(at)}` }
  }
  const arrival: Arrival = driving
    ? countdown(!route || leftAt === null ? null : leftAt + route.min * 60_000)
    : c.status === 'on_scene'
      ? route
        ? { label: 'Drive time', big: String(Math.round(route.min)), unit: 'min', sub: `at ${fmtTime(now + route.min * 60_000)} if you leave now · ${fmtKm(route.km)}` }
        : { label: 'Drive time', big: '–' }
      : { label: 'Arrived', big: fmtTime(c.timestamps.arrived) }

  const place = c.address_text?.trim() || c.location.text?.trim() || fmtLatLng(incident)
  const [street, ...more] = place.split(',').map((s) => s.trim())

  const data: MapData = useMemo(() => {
    const pins: Pin[] = [{ at: incident, kind: 'incident', label: toPatient ? 'Patient' : 'Scene' }]
    if (toPatient && base) pins.push({ at: base, kind: 'base', label: unit?.name ?? 'Station' })
    if (!toPatient && target) pins.push({ at: [target.lat, target.lng], kind: target.thrombectomy ? 'tc' : 'su', label: target.name })
    return {
      pins,
      lines: route ? [{ points: route.line, style: 'mothership' }] : [],
      fit: route?.line ?? [incident],
      maxZoom: toPatient ? 15 : 13,
    }
  }, [incident, toPatient, base, unit, target, route])

  return (
    <View style={{ flex: 1 }}>
      <MapView data={data} label={toPatient ? `The patient at ${place}` : `The route to ${target?.name ?? 'the hospital'}`} />

      <View
        accessibilityLabel="Arrival"
        style={{ position: 'absolute', top: 12, left: 12, right: 12, maxWidth: 360, borderRadius: RADIUS.container, overflow: 'hidden', borderWidth: 1, borderColor: col.border, elevation: 4 }}
      >
        <View style={{ backgroundColor: col.accentBg, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, gap: 2 }}>
          <Text type="label" style={{ color: col.onAccent }}>
            {arrival.label}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text type="display-2" hasTabularNumbers style={{ color: col.onAccent }}>
              {arrival.big}
            </Text>
            {arrival.unit && (
              <Text type="large" weight="semibold" style={{ color: col.onAccent }}>
                {arrival.unit}
              </Text>
            )}
          </View>
          {arrival.sub && (
            <Text hasTabularNumbers style={{ color: col.onAccent, opacity: 0.75 }}>
              {arrival.sub}
            </Text>
          )}
        </View>
        <View style={{ backgroundColor: col.surface, padding: 14, gap: 10 }}>
          {toPatient ? (
            <Destination icon={MapPin} title={street} lines={more.length ? [more.join(', ')] : []}>
              {c.callback_number && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Phone size={18} color={col.textSecondary} />
                  <Text color="secondary" hasTabularNumbers>
                    {c.callback_number}
                  </Text>
                </View>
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
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: col.successMuted, borderRadius: RADIUS.inner, paddingHorizontal: 10, paddingVertical: 6 }}>
                  <Lock size={16} color={col.onSuccessMuted} />
                  <Text weight="medium" style={{ color: col.onSuccessMuted }}>
                    Pre-alert sent {fmtTime(c.timestamps.prealert)}
                  </Text>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', backgroundColor: col.warningMuted, borderRadius: RADIUS.inner, paddingHorizontal: 10, paddingVertical: 6 }}>
                  <TriangleAlert size={16} color={col.onWarningMuted} />
                  <Text weight="medium" style={{ color: col.onWarningMuted }}>
                    No pre-alert sent yet
                  </Text>
                </View>
              )}
            </Destination>
          )}
        </View>
      </View>

      {route?.source === 'straight' && (
        <View style={{ position: 'absolute', bottom: 12, left: 12, backgroundColor: col.surface, borderRadius: RADIUS.inner, borderWidth: 1, borderColor: col.border, paddingHorizontal: 8, paddingVertical: 4 }}>
          <Text type="supporting" color="secondary">
            {road.isFetching ? 'Loading the road route' : toPatient ? 'Straight line: estimated drive to the patient' : 'Straight line: road route unavailable'}
          </Text>
        </View>
      )}
    </View>
  )
}
