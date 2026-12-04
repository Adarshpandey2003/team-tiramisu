import { Text } from '@astryxdesign/core/Text'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { decide } from '../../api/client'
import type { Case, Decision, Hospital } from '../../api/types'
import { MapLegend, MapView } from '../MapView'
import { fmtKm, fmtMinutes, minutesSince } from '../../lib/format'
import { Group } from '../ui/Pane'
import { boundsOf, routesFromDecision, type LatLng } from '../../lib/geo'

/** Sum of `properties.distance_km` over a strategy's GeoJSON legs (null when the backend gave none). */
function distanceKm(fc: GeoJSON.FeatureCollection | null | undefined): number | null {
  if (!fc?.features?.length) return null
  let total = 0
  for (const f of fc.features) {
    const km = (f.properties as { distance_km?: unknown } | null)?.distance_km
    if (typeof km !== 'number') return null
    total += km
  }
  return total
}

/**
 * Road geometry for both strategies of the case's decision. The case decision is computed without geometry,
 * so we ask POST /api/routing/decide with include_geometry=true once per route (hospital pair) and copy the
 * matching strategies' GeoJSON over. Until then (or if OSRM is down) the map shows straight segments.
 */
export function RouteMap({ c, hospitals }: { c: Case; hospitals: Record<string, Hospital> }) {
  const decision = c.decision
  const signature = decision
    ? decision.strategies.map((s) => `${s.key}:${s.first_hospital_id}>${s.thrombectomy_hospital_id}`).join('|')
    : ''

  const geo = useQuery({
    queryKey: ['ambulance-route', c.id, c.location.lat, c.location.lng, signature],
    enabled: !!decision,
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) =>
      decide(
        {
          lat: c.location.lat,
          lng: c.location.lng,
          race: c.race_score,
          lkw_minutes_ago: minutesSince(c.lkw_iso),
          anticoagulants: c.anticoagulants,
          phase: 'scene',
          include_geometry: true,
        },
        signal,
      ),
  })

  const merged = useMemo<Decision | null>(() => {
    if (!decision) return null
    const geoStrategies = geo.data?.strategies ?? []
    return {
      ...decision,
      strategies: decision.strategies.map((s) => {
        const g = geoStrategies.find(
          (x) =>
            x.key === s.key &&
            x.first_hospital_id === s.first_hospital_id &&
            x.thrombectomy_hospital_id === s.thrombectomy_hospital_id,
        )
        return g?.geometry ? { ...s, geometry: g.geometry } : s
      }),
    }
  }, [decision, geo.data])

  const { lat, lng } = c.location
  const incident = useMemo<LatLng>(() => [lat, lng], [lat, lng])
  const routes = useMemo(() => routesFromDecision(merged, hospitals, incident), [merged, hospitals, incident])

  const fit = useMemo(() => {
    const pts: LatLng[] = [incident]
    for (const s of decision?.strategies ?? []) {
      for (const id of [s.first_hospital_id, s.thrombectomy_hospital_id]) {
        const h = hospitals[id]
        if (h) pts.push([h.lat, h.lng])
      }
    }
    return boundsOf(pts, 0.08)
  }, [decision, hospitals, incident])

  const rec = merged?.strategies.find((s) => s.key === merged.recommended)
  const recTarget = rec ? hospitals[rec.first_hospital_id]?.name ?? rec.first_hospital_id : null
  const km = distanceKm(rec?.geometry)
  const hasRoad = !!rec?.geometry

  return (
    <Group
      label="Route"
      aside={
        <Text type="supporting" weight="semibold" hasTabularNumbers>
          {km !== null && `${fmtKm(km)}, `}
          {rec ? fmtMinutes(rec.drive_to_first_min) : ''}
        </Text>
      }
    >
      <div className="relative h-72 overflow-hidden rounded-lg border border-border">
        <MapView
          label={`Route from the incident to ${recTarget ?? 'the hospital'}`}
          incident={incident}
          incidentLabel={c.location.text || 'Incident'}
          routes={routes}
          highlightHospitalIds={decision ? [decision.recommended_hospital_id] : []}
          fitBounds={fit}
          scrollWheelZoom={false}
        />
        {(geo.isFetching || (!hasRoad && decision)) && (
          <div className="pointer-events-none absolute top-2 right-2 z-500 rounded-md border border-border bg-surface/95 px-2 py-1">
            <Text type="supporting" color="secondary">
              {geo.isFetching ? 'Loading the road route' : 'Straight lines: road route unavailable'}
            </Text>
          </div>
        )}
      </div>
      <MapLegend inline incident />
      <Text type="supporting" color="secondary">
        From {c.location.text || 'the incident'} to {recTarget ?? 'the hospital'}
      </Text>
    </Group>
  )
}
