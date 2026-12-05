// The navigation engine of "Start driving": live position (GPS via expo-location, or a simulated drive for demos),
// the route from the backend, progress along it (current step, distance to the next maneuver, remaining time),
// off-route detection with a debounced reroute from where the ambulance is, and spoken prompts.
// Positions live in memory only: they go to our backend for the route request and are never stored.
import * as Location from 'expo-location'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText } from '../shared/components/ambulance/InlineError'
import type { LatLng } from '../shared/lib/geo'
import { pointAt, sayDist, snap } from './geo'
import { fetchNavRoute, type NavRoute, type NavStep, type NavTarget } from './route'
import { hush, lowerFirst, say } from './speech'

export interface Fix {
  at: LatLng
  /** Degrees, 0 = north; course over ground. */
  heading: number
  /** m/s */
  speed: number
  accuracy: number | null
}

export interface Progress {
  /** Snapped position on the route. */
  at: LatLng
  seg: number
  along: number
  off: number
  stepIndex: number
  next: NavStep | null
  /** The maneuver after `next` ("then …"). */
  then: NavStep | null
  toNextM: number
  remainingM: number
  remainingS: number
  arrived: boolean
}

export type LocationState =
  | { kind: 'asking' }
  | { kind: 'ok' }
  | { kind: 'denied'; canAskAgain: boolean }
  | { kind: 'services_off' }
  | { kind: 'error'; message: string }

/** Off the line by more than this … */
const OFF_ROUTE_M = 50
/** … for this many fixes in a row -> reroute. */
const OFF_ROUTE_FIXES = 3
/** At most one reroute in this time. */
const REROUTE_GAP_MS = 12_000
const ARRIVED_M = 30
/** Straight-line fallback: ask for a road route again this often. */
const STRAIGHT_RETRY_MS = 30_000
/** Simulated drive: 62–80 km/h cruising, 30 km/h around turns. */
const SIM_TICK_MS = 1000

function computeProgress(route: NavRoute, fix: Fix, prevSeg: number, prevStep: number): Progress {
  const sn = snap(route.line, fix.at, prevSeg)
  const { steps, stepAlong, line } = route
  let stepIndex = Math.max(0, Math.min(prevStep, steps.length - 1))
  while (stepIndex + 1 < steps.length && stepAlong[stepIndex + 1] <= sn.along + 8) stepIndex++
  const nextIdx = stepIndex + 1 < steps.length ? stepIndex + 1 : -1
  const next = nextIdx >= 0 ? steps[nextIdx] : null
  const then = nextIdx >= 0 && nextIdx + 1 < steps.length ? steps[nextIdx + 1] : null
  const remainingM = Math.max(0, line.length - sn.along)
  const toNextM = next ? Math.max(0, stepAlong[nextIdx] - sn.along) : remainingM
  let remainingS: number
  if (steps.length > 1 && nextIdx >= 0) {
    const stepLen = stepAlong[nextIdx] - stepAlong[stepIndex] || 1
    remainingS = (steps[stepIndex].duration_s * toNextM) / stepLen
    for (let j = nextIdx; j < steps.length; j++) remainingS += steps[j].duration_s
  } else {
    remainingS = line.length > 0 ? (route.durationS * remainingM) / line.length : 0
  }
  return { at: sn.at, seg: sn.seg, along: sn.along, off: sn.off, stepIndex, next, then, toNextM, remainingM, remainingS, arrived: remainingM < ARRIVED_M }
}

export interface Navigation {
  location: LocationState
  retryLocation: () => void
  simulate: boolean
  setSimulate: (on: boolean) => void
  fix: Fix | null
  route: NavRoute | null
  progress: Progress | null
  routing: boolean
  routeError: string | null
  /** Bumps on every reroute (for a short "Rerouted" note). */
  reroutes: number
  retryRoute: () => void
}

export function useNavigation({ target, simStart, muted, initialSimulate = false }: { target: NavTarget; simStart: LatLng; muted: boolean; initialSimulate?: boolean }): Navigation {
  const [location, setLocation] = useState<LocationState>({ kind: 'asking' })
  const [simulate, setSimulateState] = useState(initialSimulate)
  const [fix, setFix] = useState<Fix | null>(null)
  const [route, setRoute] = useState<NavRoute | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [routing, setRouting] = useState(false)
  const [routeError, setRouteError] = useState<string | null>(null)
  const [reroutes, setReroutes] = useState(0)
  const [askTick, setAskTick] = useState(0)

  const routeRef = useRef<NavRoute | null>(null)
  const fixRef = useRef<Fix | null>(null)
  const segRef = useRef(0)
  const stepRef = useRef(0)
  const offCount = useRef(0)
  const lastRouteAt = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const spoken = useRef(new Set<string>())
  const mutedRef = useRef(muted)
  mutedRef.current = muted
  const targetKey = target.kind === 'hospital' ? `h:${target.id}` : `p:${target.at.join(',')}`
  const targetRef = useRef(target)
  targetRef.current = target

  const speak = useCallback((key: string, text: string, interrupt = false) => {
    if (spoken.current.has(key)) return
    spoken.current.add(key)
    if (!mutedRef.current) say(text, interrupt)
  }, [])

  useEffect(() => {
    if (muted) hush()
  }, [muted])

  // ---- route requests (first route, destination change, reroute) ----
  const requestRoute = useCallback(
    async (from: LatLng, reason: 'start' | 'reroute') => {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      lastRouteAt.current = Date.now()
      setRouting(true)
      try {
        const r = await fetchNavRoute(from, targetRef.current, ctrl.signal)
        if (ctrl.signal.aborted) return
        routeRef.current = r
        segRef.current = 0
        stepRef.current = 0
        offCount.current = 0
        setRoute(r)
        setRouteError(null)
        if (reason === 'reroute') {
          if (r.source === 'osrm') {
            setReroutes((n) => n + 1)
            speak(`reroute:${r.at}`, 'Route recalculated.', true)
          }
        } else if (r.steps[0]) {
          speak(`start:${r.at}`, `Starting navigation to ${targetRef.current.name}. ${r.steps[0].instruction}.`, true)
        }
        const f = fixRef.current
        if (f) setProgress(computeProgress(r, f, 0, 0))
      } catch (e) {
        if (ctrl.signal.aborted) return
        setRouteError(
          reason === 'reroute' ? `Could not reroute: ${errorText(e)}. Still showing the previous route.` : `No route: ${errorText(e)}`,
        )
      } finally {
        if (abortRef.current === ctrl) setRouting(false)
      }
    },
    [speak],
  )

  // ---- every new position ----
  const onFix = useCallback(
    (f: Fix, fromSim: boolean) => {
      fixRef.current = f
      setFix(f)
      const r = routeRef.current
      if (!r) return
      const p = computeProgress(r, f, segRef.current, stepRef.current)
      segRef.current = p.seg
      stepRef.current = p.stepIndex
      setProgress(p)

      // Off route: a few accurate fixes in a row away from the line -> reroute from here (debounced).
      if (!fromSim && !p.arrived && r.source === 'straight' && Date.now() - lastRouteAt.current > STRAIGHT_RETRY_MS) {
        // No road route yet (OSRM was down): try again now and then from where we are.
        void requestRoute(f.at, 'reroute')
      } else if (!fromSim && !p.arrived && r.source === 'osrm') {
        const accurate = f.accuracy === null || f.accuracy <= 40
        offCount.current = p.off > OFF_ROUTE_M && accurate ? offCount.current + 1 : 0
        if (offCount.current >= OFF_ROUTE_FIXES && Date.now() - lastRouteAt.current > REROUTE_GAP_MS) {
          offCount.current = 0
          void requestRoute(f.at, 'reroute')
        }
      }

      // Voice: ~500 m and ~100 m before each maneuver, and on arrival.
      const tag = `${r.at}:${p.stepIndex + 1}`
      if (p.arrived) {
        const last = r.steps[r.steps.length - 1]
        speak(`arrive:${r.at}`, last?.type === 'arrive' ? last.instruction : `You have arrived at ${targetRef.current.name}`, true)
      } else if (p.next) {
        const instr = p.next.type === 'arrive' ? `you will arrive at ${targetRef.current.name}` : lowerFirst(p.next.instruction)
        if (p.toNextM <= 130) {
          spoken.current.add(`${tag}:far`)
          speak(`${tag}:near`, p.toNextM >= 60 ? `In 100 metres, ${instr}.` : `${instr[0].toUpperCase()}${instr.slice(1)}.`, true)
        } else if (p.toNextM <= 550) {
          speak(`${tag}:far`, `In ${sayDist(Math.min(500, p.toNextM))}, ${instr}.`)
        }
      }
    },
    [requestRoute, speak],
  )

  // ---- GPS ----
  useEffect(() => {
    if (simulate) return
    let sub: Location.LocationSubscription | null = null
    let cancelled = false
    void (async () => {
      try {
        setLocation({ kind: 'asking' })
        const perm = await Location.requestForegroundPermissionsAsync()
        if (cancelled) return
        if (perm.status !== 'granted') {
          setLocation({ kind: 'denied', canAskAgain: perm.canAskAgain })
          return
        }
        if (!(await Location.hasServicesEnabledAsync())) {
          if (!cancelled) setLocation({ kind: 'services_off' })
          return
        }
        setLocation({ kind: 'ok' })
        let lastHeading = fixRef.current?.heading ?? 0
        const handle = (loc: Location.LocationObject) => {
          const at: LatLng = [loc.coords.latitude, loc.coords.longitude]
          const speed = Math.max(0, loc.coords.speed ?? 0)
          const h = loc.coords.heading
          let heading = lastHeading
          if (h !== null && h >= 0 && speed > 2) heading = h
          else {
            // Standing or slow: GPS course is noise; use the road's direction where we are on the route.
            const r = routeRef.current
            if (r) {
              const sn = snap(r.line, at, segRef.current)
              if (sn.off < 30) heading = pointAt(r.line, sn.along + 1).heading
            }
          }
          lastHeading = heading
          onFix({ at, heading, speed, accuracy: loc.coords.accuracy ?? null }, false)
        }
        const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000 }).catch(() => null)
        if (last && !cancelled && !fixRef.current) handle(last)
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
          handle,
          (reason) => !cancelled && setLocation({ kind: 'error', message: String(reason) }),
        )
        if (cancelled) sub.remove()
      } catch (e) {
        if (!cancelled) setLocation({ kind: 'error', message: errorText(e) })
      }
    })()
    return () => {
      cancelled = true
      sub?.remove()
    }
  }, [simulate, askTick, onFix])

  // ---- simulated drive (demo mode): a virtual ambulance along the route ----
  const simAlong = useRef(0)
  useEffect(() => {
    if (!simulate) return
    let t = 0
    const id = setInterval(() => {
      const r = routeRef.current
      if (!r || r.line.points.length < 2) return
      t += SIM_TICK_MS / 1000
      const p = progressFor(r, simAlong.current)
      const nearTurn = p.toTurnM < 70 || p.sinceTurnM < 25
      const kmh = nearTurn ? 30 : 71 + 9 * Math.sin(t / 9)
      simAlong.current = Math.min(r.line.length, simAlong.current + (kmh / 3.6) * (SIM_TICK_MS / 1000))
      const pt = pointAt(r.line, simAlong.current)
      onFix({ at: pt.at, heading: pt.heading, speed: kmh / 3.6, accuracy: 5 }, true)
    }, SIM_TICK_MS)
    return () => clearInterval(id)
  }, [simulate, onFix])

  // First route / destination change / mode change: route from where the (real or virtual) ambulance is.
  const origin = simulate ? simStart : fix?.at ?? null
  const haveOrigin = origin !== null
  const routeKey = `${targetKey}|${simulate ? 'sim' : 'gps'}`
  const routedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!haveOrigin || routedFor.current === routeKey) return
    routedFor.current = routeKey
    routeRef.current = null
    spoken.current.clear()
    simAlong.current = 0
    setRoute(null)
    setProgress(null)
    if (simulate) {
      // Put the virtual ambulance at its start at once.
      fixRef.current = { at: simStart, heading: 0, speed: 0, accuracy: 5 }
      setFix(fixRef.current)
    }
    void requestRoute(simulate ? simStart : fixRef.current!.at, 'start')
  }, [haveOrigin, routeKey, simulate, simStart, requestRoute])

  useEffect(
    () => () => {
      abortRef.current?.abort()
      hush()
    },
    [],
  )

  const setSimulate = useCallback((on: boolean) => {
    setSimulateState(on)
    if (!on) {
      fixRef.current = null
      setFix(null)
    }
  }, [])

  const retryRoute = useCallback(() => {
    const f = fixRef.current
    if (f) void requestRoute(f.at, routeRef.current ? 'reroute' : 'start')
  }, [requestRoute])

  return {
    location,
    retryLocation: () => setAskTick((n) => n + 1),
    simulate,
    setSimulate,
    fix,
    route,
    progress,
    routing,
    routeError,
    reroutes,
    retryRoute,
  }
}

/** Distances to the next / from the previous maneuver at `along` (simulated speed around turns). */
function progressFor(r: NavRoute, along: number): { toTurnM: number; sinceTurnM: number } {
  let i = 0
  while (i + 1 < r.stepAlong.length && r.stepAlong[i + 1] <= along) i++
  const next = r.stepAlong[i + 1]
  return { toTurnM: next === undefined ? Infinity : next - along, sinceTurnM: i === 0 ? Infinity : along - r.stepAlong[i] }
}

