// Incident location for the Dispatch page: geocodes the extracted address automatically and lets the call taker
// override it (map click, other candidate, typed search). State rules live in incidentLocation.ts.
// The address is only sent to our backend (GET /api/geo/search); it is never logged.

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { geoSearch, queryKeys } from '../../api/client'
import type { GeoCandidate, GeoSearchResponse, Location, TriageExtraction } from '../../api/types'
import {
  chooseCandidate,
  geocodeQueryFor,
  incidentReducer,
  initialIncidentState,
  isManual,
  normaliseQuery,
  selectIncident,
  type Incident,
} from './incidentLocation'

const LIMIT = 5
const DEBOUNCE_MS = 600
const STALE_MS = 10 * 60_000

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(id)
  }, [value, ms])
  return v
}

const geoQueryOptions = (q: string) => ({
  queryKey: queryKeys.geoSearch(q, LIMIT),
  queryFn: ({ signal }: { signal: AbortSignal }) => geoSearch(q, LIMIT, signal),
  staleTime: STALE_MS,
  retry: false as const,
})

export interface GeoView {
  /** Which list the candidates belong to. */
  kind: 'auto' | 'search'
  /** Query text the list belongs to (null = nothing to look up yet). */
  query: string | null
  candidates: GeoCandidate[]
  /** Debouncing or request in flight. */
  loading: boolean
  /** Request finished with zero candidates. */
  empty: boolean
  error: Error | null
}

export interface IncidentLocation {
  incident: Incident | null
  manual: boolean
  /** There is a call-derived (script / geocoded) pin to fall back to when auto is re-enabled. */
  hasAuto: boolean
  /** LLM-corrected German address (`location_query`) and the text as heard (`location_text`). */
  corrected: string | null
  heard: string | null
  geo: GeoView
  /** Scripted replay: provisional pin from the script (replaced by a street/house-level geocode). */
  setScript: (loc: Location) => void
  pickCandidate: (c: GeoCandidate) => void
  pickOnMap: (lat: number, lng: number) => void
  /** Typed correction: geocode it and pin the best match (manual). */
  search: (text: string) => void
  enableAuto: () => void
  reset: () => void
}

/**
 * @param extraction latest LLM extraction of the call
 * @param frozen     true once the case exists: the pin no longer follows the call
 */
export function useIncidentLocation(extraction: TriageExtraction | null | undefined, frozen: boolean): IncidentLocation {
  const qc = useQueryClient()
  const [state, dispatch] = useReducer(incidentReducer, initialIncidentState)
  // Bumped on reset so a cached result for the same address is applied again in the next call.
  const [epoch, setEpoch] = useState(0)
  const [searchQ, setSearchQ] = useState<string | null>(null)
  const searchSeq = useRef(0)

  // ---- auto: geocode the extracted address ----
  const rawQuery = geocodeQueryFor(extraction)
  const debounced = useDebounced(rawQuery, DEBOUNCE_MS)
  // Clearing is immediate (new call), only new text is debounced.
  const autoQuery = rawQuery ? debounced : null
  const autoGeo = useQuery({
    ...geoQueryOptions(autoQuery ?? ''),
    enabled: !!autoQuery,
    placeholderData: keepPreviousData,
  })

  useEffect(() => {
    if (frozen || !autoQuery || !autoGeo.data || autoGeo.isPlaceholderData) return
    dispatch({ type: 'geocoded', candidate: chooseCandidate(autoGeo.data.candidates) })
  }, [autoGeo.data, autoGeo.isPlaceholderData, autoQuery, frozen, epoch])

  // ---- manual search ----
  const searchGeo = useQuery({ ...geoQueryOptions(searchQ ?? ''), enabled: !!searchQ })

  const search = useCallback(
    (text: string) => {
      const q = normaliseQuery(text)
      if (!q) return
      const seq = ++searchSeq.current
      setSearchQ(q)
      qc.fetchQuery<GeoSearchResponse>(geoQueryOptions(q))
        .then((res) => {
          if (seq !== searchSeq.current) return
          const c = chooseCandidate(res.candidates)
          if (c) dispatch({ type: 'pick', candidate: c, source: 'search' })
        })
        .catch(() => {
          /* shown through searchGeo.error */
        })
    },
    [qc],
  )

  const reset = useCallback(() => {
    searchSeq.current += 1
    setSearchQ(null)
    setEpoch((e) => e + 1)
    dispatch({ type: 'reset' })
  }, [])

  const enableAuto = useCallback(() => {
    searchSeq.current += 1
    setSearchQ(null)
    dispatch({ type: 'enableAuto' })
  }, [])

  const setScript = useCallback((location: Location) => dispatch({ type: 'script', location }), [])
  const pickCandidate = useCallback((candidate: GeoCandidate) => dispatch({ type: 'pick', candidate }), [])
  const pickOnMap = useCallback((lat: number, lng: number) => dispatch({ type: 'map', lat, lng }), [])

  const active = searchQ ? searchGeo : autoGeo
  const activeQuery = searchQ ?? rawQuery
  const settled = !!active.data && !active.isPlaceholderData
  const geo: GeoView = {
    kind: searchQ ? 'search' : 'auto',
    query: activeQuery,
    candidates: activeQuery ? (active.data?.candidates ?? []) : [],
    loading: !!activeQuery && (active.isFetching || (!searchQ && rawQuery !== debounced)),
    empty: !!activeQuery && settled && !active.isFetching && active.data!.candidates.length === 0,
    error: activeQuery && active.isError && !active.isFetching ? (active.error as Error) : null,
  }

  return {
    incident: selectIncident(state),
    manual: isManual(state),
    hasAuto: state.auto !== null,
    corrected: normaliseQuery(extraction?.location_query),
    heard: normaliseQuery(extraction?.location_text),
    geo,
    setScript,
    pickCandidate,
    pickOnMap,
    search,
    enableAuto,
    reset,
  }
}
