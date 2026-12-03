import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { getHospitals, getScenarios, getUnits, queryKeys, type Unit } from '../api/client'
import type { Hospital } from '../api/types'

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

/** Demo scenarios for the Region page (Salzwedel pitch scenario first). */
export function useScenarios() {
  return useQuery({
    queryKey: queryKeys.scenarios,
    queryFn: ({ signal }) => getScenarios(signal),
    staleTime: Infinity,
  })
}
