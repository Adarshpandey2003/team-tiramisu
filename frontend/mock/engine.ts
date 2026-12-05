// Dev-only routing engine for the mock backend: the backend routing rules on haversine drive times.
// The real engine (backend/app/routing/engine.py) runs on the precomputed OSRM matrix.
import type {
  DecideRequest,
  Decision,
  Hospital,
  RegionCellProps,
  StrategyKey,
  StrategyResult,
  ThrombectomyWindow,
  TimeProfile,
  TransportMode,
} from '../src/api/types.ts'
import { HOSPITALS, STATE_OUTLINE } from './data.ts'

export const C = {
  version: 'mock-2026-12',
  responseMin: 12,
  onSceneMin: 20,
  /** On scene the crew still needs about this long before leaving. */
  remainingOnSceneMin: 10,
  dtn: 30,
  dtgDirect: 60,
  dido: 90,
  transferOverhead: 15,
  dtgAfterTransfer: 30,
  maxNeedleDelay: 30,
  lysisWindowMin: 270,
  detour: 1.3,
  speedKmh: 70,
  /** Helicopter: dispatch/liftoff + cruise + landing; flies only if this much faster than the road. */
  heliLiftoffMin: 10,
  heliKmh: 220,
  heliLandingMin: 5,
  heliMinGainMin: 10,
  standardEvtWindowMin: 360,
  lateEvtWindowMin: 1440,
}

/** Call -> on scene and time on scene per time profile (backend data/time_profiles.yaml, simplified). */
const PROFILES: Record<TimeProfile, { responseMin: number; onSceneMin: number }> = {
  realistic: { responseMin: 15, onSceneMin: 20 },
  target: { responseMin: 10, onSceneMin: 15 },
}

/** Rough LVO probability from RACE (logistic, ~0.5 at RACE 7). Mock only. */
export const pLvo = (race: number) => Math.round((1 / (1 + Math.exp(-0.9 * (race - 7)))) * 100) / 100

const round1 = (n: number) => Math.round(n * 10) / 10

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180
  const dLat = (bLat - aLat) * rad
  const dLng = (bLng - aLng) * rad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(s))
}

export const driveMin = (km: number) => (km * C.detour * 60) / C.speedKmh
export const flyMin = (km: number) => C.heliLiftoffMin + (km / C.heliKmh) * 60 + C.heliLandingMin

/** One leg: road, or air when a helicopter is available and at least heliMinGainMin faster. */
function leg(aLat: number, aLng: number, bLat: number, bLng: number, heli: boolean): { min: number; ground: number; mode: TransportMode } {
  const km = haversineKm(aLat, aLng, bLat, bLng)
  const ground = driveMin(km)
  const air = flyMin(km)
  return heli && ground - air >= C.heliMinGainMin ? { min: air, ground, mode: 'air' } : { min: ground, ground, mode: 'ground' }
}

function evtWindow(onsetToGroin: number | null): ThrombectomyWindow | null {
  if (onsetToGroin == null) return null
  return onsetToGroin <= C.standardEvtWindowMin ? 'standard' : onsetToGroin <= C.lateEvtWindowMin ? 'late' : 'closed'
}

function nearest(lat: number, lng: number, list: Hospital[], heli = false): { h: Hospital; min: number; ground: number; mode: TransportMode } {
  let best = { h: list[0], min: Infinity, ground: Infinity, mode: 'ground' as TransportMode }
  for (const h of list) {
    const l = leg(lat, lng, h.lat, h.lng, heli)
    if (l.min < best.min) best = { h, ...l }
  }
  return best
}

const name = (h: Hospital) => h.name

export function decide(req: DecideRequest, hospitals: Hospital[] = HOSPITALS): Decision {
  const su = hospitals.filter((h) => h.stroke_unit)
  const tc = hospitals.filter((h) => h.thrombectomy)
  const heli = req.helicopter_available === true
  const profile: TimeProfile = req.profile ?? 'realistic'
  const mode = req.decision_mode ?? 'rule'
  const P = PROFILES[profile]
  const nSU = nearest(req.lat, req.lng, su, heli)
  const nTC = nearest(req.lat, req.lng, tc, heli)
  const pre = (req.phase ?? 'dispatch') === 'dispatch' ? (req.response_min ?? P.responseMin) + P.onSceneMin : C.remainingOnSceneMin
  const lkw = req.lkw_minutes_ago ?? null
  const onset = (m: number | null) => (lkw == null || m == null ? null : round1(lkw + pre + m))

  // A: nearest stroke unit, then transfer to the thrombectomy centre nearest to it
  const sameHospital = nSU.h.thrombectomy
  const transferTo = sameHospital ? nSU.h : nearest(nSU.h.lat, nSU.h.lng, tc).h
  const transferLeg = sameHospital ? null : leg(nSU.h.lat, nSU.h.lng, transferTo.lat, transferTo.lng, heli)
  const transfer = transferLeg?.min ?? null
  const aNeedle = nSU.min + C.dtn
  const aGroin = transfer == null ? nSU.min + C.dtgDirect : nSU.min + C.dido + transfer + C.transferOverhead + C.dtgAfterTransfer
  // B: straight to the nearest thrombectomy centre
  const bNeedle = nTC.min + C.dtn
  const bGroin = nTC.min + C.dtgDirect

  const anticoagulated = req.anticoagulants === true
  const minutesAtNeedle = lkw == null ? null : lkw + pre + aNeedle
  const windowOpen = minutesAtNeedle == null || minutesAtNeedle <= C.lysisWindowMin
  const lysisPossible = !anticoagulated && windowOpen
  const race = req.race ?? null
  const lvo = race != null && race >= 5
  const p = race == null ? null : pLvo(race)
  const expected = (needle: number, groin: number) => (p == null ? null : round1(p * groin + (1 - p) * (lysisPossible ? needle : groin)))
  const aExp = expected(aNeedle, aGroin)
  const bExp = expected(bNeedle, bGroin)
  const groinSaved = aGroin - bGroin
  const needleDelay = bNeedle - aNeedle

  let recommended: StrategyKey = 'drip_and_ship'
  const why: string[] = []
  if (race == null) {
    why.push('RACE not scored yet, so the nearest stroke unit for now. The crew re-decides on scene.')
  } else if (mode === 'expected' && aExp != null && bExp != null) {
    why.push(`Expected-time mode: LVO probability ${Math.round((p ?? 0) * 100)} % weighs thrombectomy against thrombolysis.`)
    if (bExp < aExp) {
      recommended = 'mothership'
      why.push(`Direct to ${name(nTC.h)}: expected treatment ${Math.round(bExp)} min vs ${Math.round(aExp)} min.`)
    } else {
      why.push(`Nearest stroke unit ${name(nSU.h)}: expected treatment ${Math.round(aExp)} min vs ${Math.round(bExp)} min.`)
    }
  } else if (!lvo) {
    why.push(`RACE ${race} is below 5: no large-vessel occlusion suspected, so the fastest thrombolysis wins.`)
  } else {
    why.push(`RACE ${race} is 5 or more: large-vessel occlusion suspected.`)
    if (sameHospital) {
      recommended = 'mothership'
      why.push(`${name(nSU.h)} is the nearest stroke unit and also does thrombectomy. No transfer needed.`)
    } else if (!lysisPossible) {
      recommended = 'mothership'
      why.push(
        anticoagulated
          ? 'On anticoagulants: thrombolysis is not possible, so go straight to thrombectomy.'
          : 'The thrombolysis window will have closed on arrival, so go straight to thrombectomy.',
      )
      if (groinSaved > 0) why.push(`Going direct saves ${Math.round(groinSaved)} min to thrombectomy.`)
    } else if (groinSaved > 0 && needleDelay <= C.maxNeedleDelay) {
      recommended = 'mothership'
      why.push(`Going direct to ${name(nTC.h)} saves ${Math.round(groinSaved)} min to thrombectomy.`)
      why.push(
        needleDelay > 0
          ? `Thrombolysis starts ${Math.round(needleDelay)} min later, within the ${C.maxNeedleDelay} min limit.`
          : 'Thrombolysis is not delayed.',
      )
    } else if (groinSaved > 0) {
      why.push(
        `Going direct would delay thrombolysis by ${Math.round(needleDelay)} min, more than the ${C.maxNeedleDelay} min limit.`,
      )
      why.push(`Thrombolysis first at ${name(nSU.h)}, then transfer to ${name(transferTo)}.`)
    } else {
      why.push('Going direct saves no time to thrombectomy.')
    }
  }
  if (lkw == null) why.push('Last known well is unknown. Ask: it decides whether thrombolysis is possible.')
  if (heli && (nSU.mode === 'air' || nTC.mode === 'air')) why.push('Helicopter available: legs where flying saves 10+ min go by air.')

  const strategies: StrategyResult[] = [
    {
      key: 'drip_and_ship',
      label: 'Nearest stroke unit, then transfer',
      first_hospital_id: nSU.h.id,
      thrombectomy_hospital_id: transferTo.id,
      drive_to_first_min: round1(nSU.min),
      transfer_drive_min: transfer == null ? null : round1(transfer),
      needle_min: round1(aNeedle),
      groin_min: round1(aGroin),
      onset_to_needle_min: onset(aNeedle),
      onset_to_groin_min: onset(aGroin),
      geometry: null,
      transport_mode: nSU.mode,
      transfer_mode: transferLeg?.mode ?? null,
      ground_drive_to_first_min: round1(nSU.ground),
      expected_treatment_min: aExp,
      thrombectomy_window: evtWindow(onset(aGroin)),
    },
    {
      key: 'mothership',
      label: 'Direct to thrombectomy centre',
      first_hospital_id: nTC.h.id,
      thrombectomy_hospital_id: nTC.h.id,
      drive_to_first_min: round1(nTC.min),
      transfer_drive_min: null,
      needle_min: round1(bNeedle),
      groin_min: round1(bGroin),
      onset_to_needle_min: onset(bNeedle),
      onset_to_groin_min: onset(bGroin),
      geometry: null,
      transport_mode: nTC.mode,
      transfer_mode: null,
      ground_drive_to_first_min: round1(nTC.ground),
      expected_treatment_min: bExp,
      thrombectomy_window: evtWindow(onset(bGroin)),
    },
  ]
  const rec = strategies.find((s) => s.key === recommended)!
  const direct = recommended === 'mothership' && !sameHospital
  const flags: string[] = []
  if (req.onset_known === false) flags.push('onset_unknown_using_last_known_well')
  if (!windowOpen) flags.push('lysis_window_closed')
  if (rec.thrombectomy_window === 'late') flags.push('late_window_requires_advanced_imaging')
  if (rec.thrombectomy_window === 'closed') flags.push('thrombectomy_window_closed')
  if (anticoagulated) flags.push('anticoagulated_no_lysis')
  return {
    recommended,
    recommended_hospital_id: rec.first_hospital_id,
    lvo_suspected: lvo,
    lysis_possible: lysisPossible,
    nearest_stroke_unit_id: nSU.h.id,
    nearest_thrombectomy_id: nTC.h.id,
    strategies,
    baseline_hospital_id: nSU.h.id,
    minutes_saved_groin: direct ? round1(groinSaved) : 0,
    minutes_saved_needle: direct ? round1(-needleDelay) : 0,
    explanation: why,
    constants_version: `${profile}:${C.version}`,
    routing_provider: 'haversine (mock)',
    p_lvo: p,
    decision_mode: mode,
    time_profile: profile,
    helicopter_available: heli,
    recommended_transport_mode: rec.transport_mode ?? 'ground',
    flags,
  }
}

/** Ray casting on [lat, lng] pairs. */
function inside(lat: number, lng: number, poly: [number, number][]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i]
    const [yj, xj] = poly[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

export const CELL_LAT = 0.05
export const CELL_LNG = 0.075

export function regionGrid(race: number, lkwMinutesAgo: number | null, anticoagulants: boolean | null, profile: TimeProfile | null = null) {
  const features: GeoJSON.Feature<GeoJSON.Point, RegionCellProps>[] = []
  for (let lat = 50.9 + CELL_LAT / 2; lat < 53.1; lat += CELL_LAT) {
    for (let lng = 10.5 + CELL_LNG / 2; lng < 13.3; lng += CELL_LNG) {
      if (!inside(lat, lng, STATE_OUTLINE)) continue
      const d = decide({ lat, lng, race, lkw_minutes_ago: lkwMinutesAgo, anticoagulants, phase: 'dispatch', profile })
      const [a, b] = d.strategies
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [+lng.toFixed(4), +lat.toFixed(4)] },
        properties: {
          best: d.recommended,
          minutes_saved_groin: Math.max(0, Math.round(a.groin_min - b.groin_min)),
          needle_delay_min: Math.round((b.needle_min ?? 0) - (a.needle_min ?? 0)),
          nearest_su_id: d.nearest_stroke_unit_id,
          nearest_tc_id: d.nearest_thrombectomy_id,
        },
      })
    }
  }
  return {
    type: 'FeatureCollection' as const,
    features,
    cell_size_deg: CELL_LAT,
    cell_size_lng_deg: CELL_LNG,
    routing_provider: 'haversine (mock)',
    constants_version: `${profile ?? 'realistic'}:${C.version}`,
    time_profile: profile ?? 'realistic',
    params: { race, lkw_minutes_ago: lkwMinutesAgo, anticoagulants },
  }
}
