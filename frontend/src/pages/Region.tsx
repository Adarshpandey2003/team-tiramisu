// Region view for the judges: heatmap of the best prehospital strategy over Saxony-Anhalt + click-anywhere decision.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { decide, getRegionGrid, queryKeys, type RegionGridQuery, type Scenario } from '../api/client'
import { TopBarSlot } from '../components/AppShell'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { Chip } from '../components/Chip'
import { Eyebrow } from '../components/Eyebrow'
import { MapLegend, MapView } from '../components/MapView'
import { StrategyCompare } from '../components/StrategyCompare'
import { GridLayer } from '../components/region/GridLayer'
import { GridLegend } from '../components/region/GridLegend'
import { gridScale, summarizeGrid } from '../components/region/gridStyle'
import { GridHeader, SavedBanner } from '../components/region/MapOverlays'
import { RegionControls, type RegionParams } from '../components/region/RegionControls'
import { ScenarioList } from '../components/region/ScenarioList'
import { errorText as errMsg } from '../components/region/errorText'
import { useDebounced } from '../components/region/useDebounced'
import { useHospitalMap, useHospitals } from '../hooks/useHospitals'
import { boundsOf, fmtLatLng, routesFromDecision, type LatLng } from '../lib/geo'

const DEFAULT_PARAMS: RegionParams = { race: 7, lkw: 60, anticoagulants: false }


export default function RegionPage() {
  const [params, setParams] = useState<RegionParams>(DEFAULT_PARAMS)
  const [point, setPoint] = useState<LatLng | null>(null)
  const [scenarioId, setScenarioId] = useState<string | null>(null)
  // after picking a preset, zoom to its routes once they arrive (manual clicks never move the map)
  const [focusRoutes, setFocusRoutes] = useState(false)
  // the slider moves in 5-min steps; only hit the backend once it settles
  const q = useDebounced(params, 250)

  const hospitalsQuery = useHospitals()
  const hospitals = hospitalsQuery.data ?? []
  const hmap = useHospitalMap()

  const gridQ: RegionGridQuery = { race: q.race, lkw_minutes_ago: q.lkw, anticoagulants: q.anticoagulants }
  const grid = useQuery({
    queryKey: queryKeys.regionGrid(gridQ),
    queryFn: ({ signal }) => getRegionGrid(gridQ, signal),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  })
  const summary = useMemo(() => summarizeGrid(grid.data), [grid.data])
  const scale = useMemo(() => gridScale(grid.data), [grid.data])

  // Two phases: the decision itself is a ~0.2 s matrix lookup; road geometry (include_geometry) can take
  // seconds on a cold OSRM cache. Show the decision with straight segments first, then swap in the roads.
  const decideKey = ['region-decide', point?.[0], point?.[1], q.race, q.lkw, q.anticoagulants] as const
  const decideReq = (includeGeometry: boolean) => ({
    lat: point![0],
    lng: point![1],
    race: q.race,
    lkw_minutes_ago: q.lkw,
    anticoagulants: q.anticoagulants,
    phase: 'scene' as const,
    include_geometry: includeGeometry,
  })
  const decision = useQuery({
    queryKey: [...decideKey, 'fast'],
    queryFn: ({ signal }) => decide(decideReq(false), signal),
    enabled: point !== null,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  })
  const withRoads = useQuery({
    queryKey: [...decideKey, 'geometry'],
    queryFn: ({ signal }) => decide(decideReq(true), signal),
    enabled: point !== null && decision.isSuccess && !decision.isPlaceholderData,
    staleTime: Infinity,
    retry: false,
  })
  // keepPreviousData keeps the last decision while the next one loads; drop it once the pin is cleared
  const shownDecision = point ? (withRoads.data ?? decision.data) : undefined
  const roadsNote = !shownDecision
    ? null
    : withRoads.data
      ? null
      : withRoads.isError
        ? 'Road geometry unavailable: straight lines shown (times are unaffected).'
        : 'Loading road geometry…'
  const routes = useMemo(() => routesFromDecision(shownDecision, hmap, point), [shownDecision, hmap, point])
  const fitBounds = useMemo(
    () => (focusRoutes && point && shownDecision ? boundsOf([point, ...routes.flatMap((r) => r.lines.flat())], 0.12) : null),
    [focusRoutes, point, shownDecision, routes],
  )

  const changeParams = (next: RegionParams) => {
    setParams(next)
    setScenarioId(null)
    setFocusRoutes(false)
  }
  const selectScenario = (s: Scenario) => {
    setParams({ race: s.race, lkw: s.lkw_minutes_ago, anticoagulants: s.anticoagulants })
    setPoint([s.lat, s.lng])
    setScenarioId(s.id)
    setFocusRoutes(true)
  }
  const clickMap = (lat: number, lng: number) => {
    setPoint([lat, lng])
    setScenarioId(null)
    setFocusRoutes(false)
  }

  const gridProvider = (grid.data as { routing_provider?: string } | undefined)?.routing_provider

  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-[minmax(340px,400px)_minmax(0,1fr)]">
      <TopBarSlot>
        <Chip tone="neutral">Region · Saxony-Anhalt</Chip>
        {gridProvider && <Chip tone="secure">routing · {gridProvider}</Chip>}
      </TopBarSlot>

      {/* ---------- sidebar ---------- */}
      <aside className="min-w-0 space-y-6 overflow-x-hidden overflow-y-auto border-b border-line p-5 lg:border-r lg:border-b-0">
        <section>
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <Eyebrow index={1}>Scenario</Eyebrow>
            <span className="font-mono text-[11px] text-ink-muted">deterministic · no LLM</span>
          </div>
          <RegionControls value={params} onChange={changeParams} />
        </section>

        <section>
          <Eyebrow index={2} className="mb-3">
            Presets
          </Eyebrow>
          <ScenarioList activeId={scenarioId} onSelect={selectScenario} />
        </section>

        <Card
          index={3}
          eyebrow="Strategy compare"
          title={point ? <span className="num text-sm">{fmtLatLng(point, 3)}</span> : 'Click the map'}
          actions={
            point && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPoint(null)
                  setScenarioId(null)
                }}
              >
                Clear
              </Button>
            )
          }
        >
          {point && !shownDecision && decision.isFetching ? (
            <div className="space-y-2" aria-busy>
              <div className="h-6 w-1/2 animate-pulse rounded-card bg-surface" />
              <div className="h-40 animate-pulse rounded-card bg-surface" />
            </div>
          ) : decision.isError && point ? (
            <div className="rounded-card border border-critical/30 bg-critical-tint p-3 text-sm text-critical">
              Could not compute a route for this point: {errMsg(decision.error)}
              <div className="mt-2">
                <Button size="sm" variant="secondary" onClick={() => decision.refetch()}>
                  Retry
                </Button>
              </div>
            </div>
          ) : (
            <StrategyCompare
              decision={shownDecision}
              hospitals={hmap}
              hideSaved
              loading={decision.isFetching}
            />
          )}
          {roadsNote && <p className="mt-3 font-mono text-[11px] text-ink-muted">{roadsNote}</p>}
        </Card>

        <section className="border-t border-line pt-4">
          <Eyebrow className="mb-3">Map legend</Eyebrow>
          <GridLegend scale={scale} />
          <p className="mt-3 text-[11px] leading-snug text-ink-muted">
            Each square is a ~3 km grid point. Colour = strategy the deterministic engine recommends there for the
            settings above, using precomputed drive times. Hover a square for details.
          </p>
        </section>
      </aside>

      {/* ---------- map ---------- */}
      <div className="relative min-h-[70vh] bg-surface p-3 lg:min-h-0">
        <div className="relative h-full">
          <MapView
            incident={point}
            incidentLabel={point ? `Incident · ${fmtLatLng(point, 3)}` : undefined}
            routes={routes}
            highlightHospitalIds={shownDecision ? [shownDecision.recommended_hospital_id] : []}
            onClick={clickMap}
            fitBounds={fitBounds}
          >
            <GridLayer grid={grid.data} hospitals={hmap} />
          </MapView>
          <MapLegend />
          <div className="pointer-events-none absolute inset-x-3 top-3 z-500 flex flex-wrap items-start justify-between gap-3">
            <GridHeader
              race={q.race}
              summary={summary}
              hospitals={hospitals}
              loading={grid.isPending}
              fetching={grid.isFetching}
              error={grid.isError ? errMsg(grid.error) : null}
              onRetry={() => grid.refetch()}
            />
            <SavedBanner
              decision={shownDecision}
              hospitals={hmap}
              loading={decision.isFetching}
              error={decision.isError && point ? errMsg(decision.error) : null}
            />
          </div>
          {!point && !grid.isPending && (
            <div className="pointer-events-none absolute inset-x-0 bottom-8 z-500 flex justify-center">
              <span className="rounded-full border border-line bg-canvas/95 px-3 py-1 font-mono text-[11px] text-ink-soft shadow-sm">
                Click anywhere to place an incident
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
