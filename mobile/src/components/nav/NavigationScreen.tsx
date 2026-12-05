// "Start driving": a car-navigation view for the crew. Big, high-contrast guidance (next maneuver arrow, distance,
// instruction, then-next), a heading-up following map, and at the bottom the ETA, remaining minutes and km, the
// destination and the stroke-specific twist: the thrombolysis (lysis) window countdown from last known well, now and
// at arrival. Voice prompts (mute is remembered), off-route rerouting, a simulated drive for indoor demos, and a
// hand-off to Google Maps for the hospital. The screen stays awake while it is open.
// Map: MapLibre (3D, tilted) in the dev build when its native module is present; Leaflet in a WebView everywhere else.
import { useKeepAwake } from 'expo-keep-awake'
import { Ambulance, Car, ExternalLink, LocateFixed, Route as RouteIcon, Volume2, VolumeX, X } from 'lucide-react-native'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert, Linking, Pressable, View, type LayoutChangeEvent } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { loadMapLibre } from '../../native/optional'
import { bearing, fmtDist } from '../../nav/geo'
import type { NavTarget } from '../../nav/route'
import { useNavigation, type Navigation } from '../../nav/useNavigation'
import { useSettings } from '../../settings/SettingsProvider'
import type { Unit } from '../../shared/api/client'
import type { Case } from '../../shared/api/types'
import { useHospitalMap } from '../../shared/hooks/useHospitals'
import { useNow } from '../../shared/hooks/useNow'
import { fmtMinutes, fmtTime, toMs } from '../../shared/lib/format'
import type { LatLng } from '../../shared/lib/geo'
import { RADIUS, TOUCH, useTheme } from '../../theme/tokens'
import { Button } from '../../ui/Button'
import { Spinner } from '../../ui/Misc'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { Text } from '../../ui/Text'
import { ManeuverIcon } from './ManeuverIcon'
import { NavMapNative } from './NavMapNative'
import { NavMapWeb } from './NavMapWeb'

/** High-contrast guidance colours (fixed, not themed: readable in sun and at night). */
const BANNER = '#0f4d2e'
const BANNER_DARK = '#0a3720'
const SIM = '#ffce2f'
const LYSIS_WINDOW_MIN = 270

export type NavDestination = 'patient' | 'hospital'

/** Where "Start driving" goes by default: the patient before the crew is on scene, then the hospital. */
export const defaultDestination = (c: Case): NavDestination => (c.status === 'new' || c.status === 'dispatched' ? 'patient' : 'hospital')
export const hospitalTargetId = (c: Case): string | null => c.prealert_hospital_id ?? c.decision?.recommended_hospital_id ?? c.target_hospital_id ?? null

export function NavigationScreen({ c, unit, initial, onClose }: { c: Case; unit: Unit | undefined; initial: NavDestination; onClose: () => void }) {
  useKeepAwake('tib-navigation')
  const hospitals = useHospitalMap()
  const canPatient = c.status === 'new' || c.status === 'dispatched'
  const [dest, setDest] = useState<NavDestination>(canPatient ? initial : 'hospital')
  // A simulated drive carries on when the crew switches the destination.
  const [simulating, setSimulating] = useState(false)
  const hid = hospitalTargetId(c)
  const hospital = hid ? hospitals[hid] : undefined
  const incident = useMemo<LatLng>(() => [c.location.lat, c.location.lng], [c.location.lat, c.location.lng])

  const target = useMemo<NavTarget | null>(() => {
    if (dest === 'patient') return { kind: 'patient', name: 'the patient', at: incident }
    return hospital ? { kind: 'hospital', id: hospital.id, name: hospital.short_name ?? hospital.name, at: [hospital.lat, hospital.lng] } : null
  }, [dest, incident, hospital])
  // Demo start of the virtual ambulance: the station for the patient leg, the scene for the hospital leg.
  const simStart = useMemo<LatLng>(
    () => (dest === 'patient' ? (unit ? [unit.base_lat, unit.base_lng] : [incident[0] - 0.03, incident[1] - 0.02]) : incident),
    [dest, unit, incident],
  )

  if (!target) {
    return (
      <Shell onClose={onClose}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
          {hid ? <Spinner label="Loading" /> : null}
          <Text type="large" align="center">
            {hid ? 'Loading the hospital…' : 'No hospital chosen yet: score RACE or send the pre-alert first.'}
          </Text>
          {canPatient && <Button size="lg" label="Drive to the patient instead" onPress={() => setDest('patient')} />}
        </View>
      </Shell>
    )
  }
  return (
    <Navigator
      key={`${dest}:${target.kind === 'hospital' ? target.id : ''}`}
      c={c}
      target={target}
      simStart={simStart}
      dest={dest}
      canPatient={canPatient}
      hasHospital={!!hospital}
      simulateInitially={simulating}
      onSimulate={setSimulating}
      onDest={setDest}
      onClose={onClose}
    />
  )
}

function Shell({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flex: 1, backgroundColor: c.body, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', padding: 8 }}>
        <Button variant="secondary" icon={X} label="Exit navigation" onPress={onClose} />
      </View>
      {children}
    </View>
  )
}

function Navigator({
  c,
  target,
  simStart,
  dest,
  canPatient,
  hasHospital,
  simulateInitially,
  onSimulate,
  onDest,
  onClose,
}: {
  c: Case
  target: NavTarget
  simStart: LatLng
  dest: NavDestination
  canPatient: boolean
  hasHospital: boolean
  simulateInitially: boolean
  onSimulate: (on: boolean) => void
  onDest: (d: NavDestination) => void
  onClose: () => void
}) {
  const { c: col } = useTheme()
  const safe = useSafeAreaInsets()
  const { navMuted, setNavMuted } = useSettings()
  const nav = useNavigation({ target, simStart, muted: navMuted, initialSimulate: simulateInitially })
  useEffect(() => onSimulate(nav.simulate), [nav.simulate, onSimulate])
  const now = useNow(1000)
  const [follow, setFollow] = useState(true)
  const [overviewTick, setOverviewTick] = useState(0)
  const [topH, setTopH] = useState(0)
  const [bottomH, setBottomH] = useState(0)
  const ml = useMemo(() => loadMapLibre(), [])

  const { route, progress, fix } = nav
  const routePts = route?.line.points ?? []
  const vehicle = fix ? { at: fix.at, heading: fix.heading } : null
  const split = progress ? { seg: progress.seg, at: progress.at } : null
  const remainingS = progress?.remainingS ?? route?.durationS ?? null
  const remainingM = progress?.remainingM ?? route?.distanceM ?? null
  const eta = remainingS !== null ? now + remainingS * 1000 : null

  // The stroke twist: minutes left in the 4.5 h lysis window, now and when we get there.
  const lkwMs = c.lkw_iso ? toMs(c.lkw_iso) : NaN
  const lysisLeft = Number.isFinite(lkwMs) ? LYSIS_WINDOW_MIN - (now - lkwMs) / 60_000 : null
  const lysisAtArrival = lysisLeft !== null && remainingS !== null ? lysisLeft - remainingS / 60 : null

  const openGoogle = () => {
    if (target.kind !== 'hospital') return
    const [lat, lng] = target.at
    Alert.alert('Open in Google Maps?', `This hands the destination (${target.name}) to Google Maps. Your route and position then go to Google, not to Time is Brain.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Open Google Maps',
        onPress: () =>
          void Linking.openURL(`google.navigation:q=${lat},${lng}&mode=d`).catch(() =>
            Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`).catch(() => undefined),
          ),
      },
    ])
  }

  const mapProps = {
    route: routePts,
    dest: { at: target.at, kind: target.kind },
    vehicle,
    split,
    follow,
    onUserPan: () => setFollow(false),
    insets: { top: topH, bottom: bottomH },
    overviewTick,
  }

  return (
    <View style={{ flex: 1, backgroundColor: col.muted }}>
      {ml ? <NavMapNative ml={ml} {...mapProps} /> : <NavMapWeb {...mapProps} />}

      {/* ---- top: next maneuver ---- */}
      <View onLayout={(e: LayoutChangeEvent) => setTopH(e.nativeEvent.layout.height)} style={{ position: 'absolute', top: 0, left: 0, right: 0 }} pointerEvents="box-none">
        <View style={{ backgroundColor: BANNER, paddingTop: safe.top + 10, paddingHorizontal: 16, paddingBottom: 14 }}>
          <Guidance nav={nav} target={target} />
        </View>
        {progress?.then && !progress.arrived && route && route.steps.length > 1 && (
          <View style={{ backgroundColor: BANNER_DARK, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 8, alignSelf: 'flex-start', borderBottomRightRadius: RADIUS.container }}>
            <Text type="supporting" weight="semibold" style={{ color: '#ffffff' }}>
              Then
            </Text>
            <ManeuverIcon step={progress.then} size={22} color="#ffffff" />
            <Text type="supporting" style={{ color: '#ffffff', maxWidth: 260 }} maxLines={1}>
              {progress.then.instruction}
            </Text>
          </View>
        )}
        {nav.simulate && (
          <View style={{ backgroundColor: SIM, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, marginTop: 8, marginHorizontal: 12, borderRadius: RADIUS.element, borderWidth: 2, borderColor: '#000000' }}>
            <Car size={20} color="#000000" />
            <Text weight="bold" style={{ color: '#000000', flex: 1 }}>
              SIMULATED DRIVE · demo, not the real position
            </Text>
          </View>
        )}
        {nav.routeError && (
          <View style={{ backgroundColor: col.errorMuted, padding: 10, marginTop: 8, marginHorizontal: 12, borderRadius: RADIUS.element, gap: 6 }}>
            <Text weight="medium" style={{ color: col.onErrorMuted }}>
              {nav.routeError}
            </Text>
            {fix && <Button size="sm" label="Try again" onPress={nav.retryRoute} />}
          </View>
        )}
        {route?.source === 'straight' && !nav.routeError && (
          <View style={{ backgroundColor: col.warningMuted, padding: 10, marginTop: 8, marginHorizontal: 12, borderRadius: RADIUS.element }}>
            <Text weight="medium" style={{ color: col.onWarningMuted }}>
              {route.fallbackReason ?? 'Straight line: no road route'}. Retrying every 30 s.
            </Text>
          </View>
        )}
        {!nav.simulate && nav.location.kind !== 'ok' && <LocationHelp nav={nav} />}
      </View>

      {/* ---- right: map buttons ---- */}
      <View pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom: bottomH + 12, gap: 10, alignItems: 'flex-end' }}>
        {!follow && vehicle && (
          <Button variant="primary" size="lg" icon={LocateFixed} label="Re-centre" onPress={() => setFollow(true)} />
        )}
        {routePts.length > 1 && (
          <Button
            variant="secondary"
            isIconOnly
            icon={RouteIcon}
            label="Show the whole route"
            onPress={() => {
              setFollow(false)
              setOverviewTick((n) => n + 1)
            }}
          />
        )}
      </View>

      {/* ---- bottom: ETA, remaining, destination, lysis window, controls ---- */}
      <View
        onLayout={(e: LayoutChangeEvent) => setBottomH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: col.surface, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingHorizontal: 16, paddingTop: 12, paddingBottom: safe.bottom + 12, gap: 10, elevation: 12 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14 }}>
          <View>
            <Text type="label" color="secondary">
              Arrival
            </Text>
            <Text type="display-3" weight="bold" hasTabularNumbers style={{ color: col.success }}>
              {eta !== null && !progress?.arrived ? fmtTime(eta) : progress?.arrived ? 'Here' : '–'}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text type="large" weight="semibold" hasTabularNumbers>
              {remainingS !== null && !progress?.arrived ? `${Math.max(1, Math.round(remainingS / 60))} min · ${fmtDist(remainingM ?? 0)}` : progress?.arrived ? 'Arrived' : nav.routing ? 'Routing…' : '–'}
            </Text>
            <Text color="secondary" maxLines={1}>
              {target.kind === 'hospital' ? `To ${target.name}` : 'To the patient'}
            </Text>
          </View>
        </View>

        <LysisChip left={lysisLeft} atArrival={progress?.arrived ? null : lysisAtArrival} />

        {canPatient && hasHospital && (
          <SegmentedControl
            label="Drive to"
            size="sm"
            value={dest}
            onChange={(v) => onDest(v as NavDestination)}
            items={[
              { value: 'patient', label: 'Patient' },
              { value: 'hospital', label: 'Hospital' },
            ]}
          />
        )}

        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Button variant="secondary" isIconOnly icon={navMuted ? VolumeX : Volume2} label={navMuted ? 'Unmute voice prompts' : 'Mute voice prompts'} onPress={() => setNavMuted(!navMuted)} />
          <Button
            variant={nav.simulate ? 'primary' : 'secondary'}
            icon={Ambulance}
            label={nav.simulate ? 'Stop simulation' : 'Simulate drive'}
            onPress={() => {
              nav.setSimulate(!nav.simulate)
              setFollow(true)
            }}
          />
          <View style={{ flex: 1 }} />
          <Button variant="danger" icon={X} label="Exit" onPress={onClose} />
        </View>

        {target.kind === 'hospital' ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Open in Google Maps" onPress={openGoogle} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 }}>
            <ExternalLink size={16} color={col.textSecondary} />
            <Text type="supporting" color="secondary" style={{ flex: 1 }}>
              Open in Google Maps (hands the hospital destination to Google)
            </Text>
          </Pressable>
        ) : (
          <Text type="supporting" color="secondary">
            The patient's location is not handed to Google Maps. Routes come from the Time is Brain backend; positions are not stored.
          </Text>
        )}
      </View>
    </View>
  )
}

function Guidance({ nav, target }: { nav: Navigation; target: NavTarget }) {
  const { route, progress, fix } = nav
  const white = { color: '#ffffff' }
  if (progress?.arrived) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <ManeuverIcon step={{ type: 'arrive', modifier: null }} size={52} color="#ffffff" />
        <Text type="display-3" weight="bold" style={[white, { flex: 1 }]}>
          {target.kind === 'hospital' ? `Arrived at ${target.name}` : 'Arrived at the patient'}
        </Text>
      </View>
    )
  }
  if (!route) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
        <Text type="large" weight="semibold" style={white}>
          {nav.routing ? `Finding the route to ${target.name}…` : nav.simulate || fix ? `Route to ${target.name}` : 'Waiting for your position…'}
        </Text>
      </View>
    )
  }
  if (route.steps.length < 2 || !progress) {
    // No turn-by-turn (straight-line fallback): the direction to the destination, relative to where we are heading.
    const rel = fix ? bearing(fix.at, target.at) - fix.heading : 0
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ transform: [{ rotate: `${rel}deg` }] }}>
          <ManeuverIcon step={{ type: 'turn', modifier: 'straight' }} size={52} color="#ffffff" />
        </View>
        <View style={{ flex: 1 }}>
          <Text type="display-2" weight="bold" hasTabularNumbers style={white}>
            {fmtDist(progress?.remainingM ?? route.distanceM)}
          </Text>
          <Text type="large" weight="semibold" style={white} maxLines={2}>
            Head towards {target.name}
          </Text>
        </View>
      </View>
    )
  }
  const next = progress.next
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }} accessibilityLiveRegion="polite">
      <ManeuverIcon step={next} size={60} color="#ffffff" />
      <View style={{ flex: 1 }}>
        <Text type="display-2" weight="bold" hasTabularNumbers style={white}>
          {fmtDist(progress.toNextM)}
        </Text>
        <Text type="large" weight="semibold" style={[white, { fontSize: 21, lineHeight: 27 }]} maxLines={2}>
          {next?.instruction ?? `Continue to ${target.name}`}
        </Text>
      </View>
    </View>
  )
}

function LysisChip({ left, atArrival }: { left: number | null; atArrival: number | null }) {
  const { c } = useTheme()
  if (left === null) {
    return (
      <View style={{ backgroundColor: c.muted, borderRadius: RADIUS.element, paddingHorizontal: 12, paddingVertical: 8 }}>
        <Text weight="medium" color="secondary">
          Lysis window: last known well unknown
        </Text>
      </View>
    )
  }
  const closed = left <= 0
  const closesOnTheWay = !closed && atArrival !== null && atArrival <= 0
  const warn = !closed && (left <= 90 || closesOnTheWay)
  const bg = closed || closesOnTheWay ? c.errorMuted : warn ? c.warningMuted : c.successMuted
  const fg = closed || closesOnTheWay ? c.onErrorMuted : warn ? c.onWarningMuted : c.onSuccessMuted
  return (
    <View style={{ backgroundColor: bg, borderRadius: RADIUS.element, paddingHorizontal: 12, paddingVertical: 8, minHeight: TOUCH.min - 8, justifyContent: 'center' }} accessibilityLabel="Thrombolysis window">
      <Text weight="bold" hasTabularNumbers style={{ color: fg }}>
        {closed ? 'Lysis window (4.5 h) closed · thrombectomy up to 24 h' : `Lysis window: ${fmtMinutes(left)} left`}
      </Text>
      {!closed && atArrival !== null && (
        <Text type="supporting" hasTabularNumbers style={{ color: fg }}>
          {closesOnTheWay ? 'Closes before arrival' : `${fmtMinutes(atArrival)} left at arrival`}
        </Text>
      )}
    </View>
  )
}

function LocationHelp({ nav }: { nav: Navigation }) {
  const { c } = useTheme()
  const l = nav.location
  const text =
    l.kind === 'asking'
      ? 'Asking for your location…'
      : l.kind === 'denied'
        ? l.canAskAgain
          ? 'Navigation needs your location. Allow it, or use "Simulate drive" for a demo.'
          : 'Location is blocked for this app. Open the app settings → Permissions → Location → Allow while using the app.'
        : l.kind === 'services_off'
          ? 'Location (GPS) is switched off on this phone. Turn it on in the quick settings, then try again.'
          : `Location unavailable: ${l.kind === 'error' ? l.message : 'unknown'}`
  return (
    <View style={{ backgroundColor: c.surface, padding: 12, marginTop: 8, marginHorizontal: 12, borderRadius: RADIUS.element, gap: 8, borderWidth: 1, borderColor: c.borderStrong }}>
      <Text weight="medium">{text}</Text>
      {l.kind !== 'asking' && (
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {l.kind === 'denied' && !l.canAskAgain ? (
            <Button size="sm" variant="primary" label="Open settings" onPress={() => void Linking.openSettings()} />
          ) : (
            <Button size="sm" variant="primary" label={l.kind === 'denied' ? 'Allow location' : 'Try again'} onPress={nav.retryLocation} />
          )}
          <Button size="sm" icon={Ambulance} label="Simulate drive" onPress={() => nav.setSimulate(true)} />
        </View>
      )}
    </View>
  )
}
