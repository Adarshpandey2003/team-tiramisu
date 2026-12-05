// GENERATED COPY of team-tiramisu/frontend/src/hooks/useHospitals.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { getHospitals, getScenarios, getUnits, queryKeys, type Unit } from '../api/client'
import type { Hospital, TimeProfile } from '../api/types'

/** All hospitals (static per backend run, cached forever). `data` is `Hospital[] | undefined`. */
export function useHospitals() {
  return useQuery({
    queryKey: queryKeys.hospitals,
    queryFn: ({ signal }) => getHospitals(signal),
    staleTime: Infinity,
  })
}

/** `{[hospital_id]: Hospital}` lookup built from `useHospitals()`; empty object while loading. */
export function useHospitalMap(): Record<string, Hospital> {
  const { data } = useHospitals()
  return useMemo(() => Object.fromEntries((data ?? []).map((h) => [h.id, h])), [data])
}

/** Ambulance units (`RTW-MD-1`, ...). `data` is `Unit[] | undefined`. */
export function useUnits() {
  return useQuery({
    queryKey: queryKeys.units,
    queryFn: ({ signal }) => getUnits(signal),
    staleTime: Infinity,
  })
}

/** `{[unit_id]: Unit}` lookup. */
export function useUnitMap(): Record<string, Unit> {
  const { data } = useUnits()
  return useMemo(() => Object.fromEntries((data ?? []).map((u) => [u.id, u])), [data])
}

/** Handout SHOW-01..08 cases (Region presets, Dispatch "load SHOW case"). `lkw_minutes_ago` depends on the profile. */
export function useScenarios(profile?: TimeProfile | null) {
  const q = { profile: profile ?? undefined }
  return useQuery({
    queryKey: queryKeys.scenarios(q),
    queryFn: ({ signal }) => getScenarios(q, signal),
    staleTime: Infinity,
  })
}
