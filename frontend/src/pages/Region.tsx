// Region view: where in Saxony-Anhalt going direct to a thrombectomy centre beats the nearest stroke unit, for a
// patient you set up yourself; drop a pin anywhere to see the full comparison. Fixed rules, no AI.
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { MousePointerClick, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { decide, getRegionGrid, queryKeys, type RegionGridQuery } from '../api/client'
import type { DecideRequest, Scenario } from '../api/types'
import { MapLegend, MapView } from '../components/MapView'
import { DEFAULT_ROUTING, RoutingOptionsControl, toDecideFields, type RoutingChoice } from '../components/RoutingOptionsControl'
import { StrategyCompare } from '../components/StrategyCompare'
import { GridLayer } from '../components/region/GridLayer'
import { GridLegend } from '../components/region/GridLegend'
import { gridScale, summarizeGrid } from '../components/region/gridStyle'
import { RegionControls, type RegionParams } from '../components/region/RegionControls'
import { ScenarioList } from '../components/region/ScenarioList'
import { errorText as errMsg } from '../components/region/errorText'
import { useDebounced } from '../components/region/useDebounced'
import { Pane, PaneSection } from '../components/ui/Pane'
import { useHospitalMap, useScenarios } from '../hooks/useHospitals'
import { boundsOf, fmtLatLng, routesFromDecision, type LatLng } from '../lib/geo'

const DEFAULT_PARAMS: RegionParams = { race: 7, lkw: 60, anticoagulants: false }
/** Width the pin panel covers on the map: it floats from lg (400 px) and xl (440 px), plus its 16 px margin. */
const panelInset = () => (window.innerWidth >= 1280 ? 456 : window.innerWidth >= 1024 ? 416 : 0)
const overlay = 'rounded-lg border border-border bg-surface [box-shadow:var(--shadow-med)]'

export default function RegionPage() {
  const [params, setParams] = useState<RegionParams>(DEFAULT_PARAMS)
  const [point, setPoint] = useState<LatLng | null>(null)
  const [scenarioId, setScenarioId] = useState<string | null>(null)
  const [routing, setRouting] = useState<RoutingChoice>(DEFAULT_ROUTING)
  /** false = wake-up / unwitnessed (from a handout case); the LKW is then the last-known-well. */
  const [onsetKnown, setOnsetKnown] = useState<boolean | null>(null)
  // after picking a preset, zoom to its routes once they arrive (manual clicks never move the map)
  const [focusRoutes, setFocusRoutes] = useState(false)
  // the slider moves in 5-min steps; only hit the backend once it settles
  const q = useDebounced(params, 250)

  const hmap = useHospitalMap()
  const scenarios = useScenarios(routing.profile)

  // The heatmap knows only the time profile (always road transport, rule mode); helicopter and decision mode
  // only change the comparison at the pin.
  const gridQ: RegionGridQuery = {
    race: q.race,
    lkw_minutes_ago: q.lkw,
    anticoagulants: q.anticoagulants,
    profile: routing.profile,
  }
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
  const decideKey = [
    'region-decide',
    point?.[0],
    point?.[1],
    q.race,
    q.lkw,
    q.anticoagulants,
    routing.helicopter,
    routing.profile,
    routing.mode,
    onsetKnown,
  ] as const
  const decideReq = (includeGeometry: boolean): DecideRequest => ({
    lat: point![0],
    lng: point![1],
    race: q.race,
    lkw_minutes_ago: q.lkw,
    anticoagulants: q.anticoagulants,
    phase: 'scene',
    include_geometry: includeGeometry,
    ...toDecideFields(routing),
    onset_known: onsetKnown,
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
        ? 'Road route unavailable: straight lines shown. The times are not affected.'
        : 'Loading the road route'
  const routes = useMemo(() => routesFromDecision(shownDecision, hmap, point), [shownDecision, hmap, point])
  const fitBounds = useMemo(
    () => (focusRoutes && point && shownDecision ? boundsOf([point, ...routes.flatMap((r) => r.lines.flat())], 0.12) : null),
    [focusRoutes, point, shownDecision, routes],
  )

  const changeParams = (next: RegionParams) => {
    setParams(next)
    setScenarioId(null)
    setOnsetKnown(null)
    setFocusRoutes(false)
  }
  const selectScenario = (s: Scenario) => {
    // Handout cases carry no anticoagulant status (null = unknown); the switch shows it as "no".
    setParams({ race: s.race, lkw: Math.round(s.lkw_minutes_ago), anticoagulants: s.anticoagulants ?? false })
    setRouting((r) => ({ ...r, helicopter: s.helicopter_available ?? false }))
    setOnsetKnown(s.onset_known ?? null)
    setPoint([s.lat, s.lng])
    setScenarioId(s.id)
    setFocusRoutes(true)
  }
  const clickMap = (lat: number, lng: number) => {
    setPoint([lat, lng])
    setScenarioId(null)
    setOnsetKnown(null)
    setFocusRoutes(false)
  }
  const clearPin = () => {
    setPoint(null)
    setScenarioId(null)
    setOnsetKnown(null)
  }

  const provider = grid.data?.routing_provider
  const scenarioName = scenarios.data?.find((s) => s.id === scenarioId)?.name

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-border bg-surface px-5 py-2">
        <span className="inline-flex min-w-0 items-center gap-2">
          {grid.isFetching && <Spinner size="sm" aria-label="Updating the map" />}
          <Text weight="semibold" hasTabularNumbers>
            {grid.isPending
              ? 'Calculating the map'
              : summary
                ? `RACE ${q.race}: going direct wins in ${Math.round(summary.mothershipShare * 100)} % of the region` +
                  (summary.medianSaved !== null ? `, typically ${Math.round(summary.medianSaved)} min sooner to thrombectomy` : '')
                : 'No map data'}
          </Text>
        </span>
        <Text type="supporting" color="secondary">
          Fixed rules, no AI{provider ? `. Drive times: ${provider}` : ''}
        </Text>
      </div>

      {grid.isError && (
        <div className="border-b border-border bg-surface px-5 py-3">
          <Banner
            status="error"
            title="The map could not be calculated"
            description={errMsg(grid.error)}
            endContent={<Button size="sm" label="Try again" onClick={() => void grid.refetch()} />}
          />
        </div>
      )}

      <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-1 overflow-y-auto lg:auto-rows-auto lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)] lg:overflow-hidden">
        <Pane title="The patient" className="border-b border-border lg:border-r lg:border-b-0">
          <div className="flex flex-col gap-6">
            <Text as="p" color="secondary">
              Set up a patient and the map shows, for every place in Saxony-Anhalt, where the ambulance should go first.
            </Text>
            <RegionControls value={params} onChange={changeParams} />
            <PaneSection title="Transport and rules">
              <RoutingOptionsControl value={routing} onChange={setRouting} />
              <Text type="supporting" color="secondary">
                The heatmap follows the time profile only: it always assumes road transport and the standard rule.
                Helicopter and decision mode change the comparison at the pin.
              </Text>
            </PaneSection>
            <PaneSection title="Showcase cases from the handout">
              <ScenarioList activeId={scenarioId} onSelect={selectScenario} profile={routing.profile} />
            </PaneSection>
            <PaneSection title="What the colours mean">
              <GridLegend scale={scale} />
              <MapLegend inline routes={point !== null} incident={point !== null} />
              <Text type="supporting" color="secondary">
                Each square is about 3 km wide. Hover a square for its numbers.
              </Text>
            </PaneSection>
          </div>
        </Pane>

        <div className="relative flex min-h-0 flex-col">
          <div className="relative h-[60vh] min-h-80 lg:h-auto lg:flex-1">
            <MapView
              label="Map of Saxony-Anhalt: best first destination"
              incident={point}
              incidentLabel={point ? `Pin at ${fmtLatLng(point, 3)}` : undefined}
              routes={routes}
              highlightHospitalIds={shownDecision ? [shownDecision.recommended_hospital_id] : []}
              onClick={clickMap}
              fitBounds={fitBounds}
              fitInsetRight={panelInset()}
            >
              <GridLayer grid={grid.data} hospitals={hmap} />
            </MapView>
            {!point && !grid.isPending && (
              <div className="pointer-events-none absolute inset-x-0 bottom-8 z-500 flex justify-center px-4">
                <span className={`${overlay} inline-flex items-center gap-2 px-4 py-2.5`}>
                  <Icon icon={MousePointerClick} size="sm" />
                  <Text weight="medium">Click anywhere on the map to compare both options there</Text>
                </span>
              </div>
            )}
          </div>

          {point && (
            <section
              aria-label="Comparison at the pin"
              className="z-500 flex flex-col gap-4 border-t border-border bg-surface p-5 lg:absolute lg:top-4 lg:right-4 lg:max-h-[calc(100%-2rem)] lg:w-[400px] xl:w-[440px] lg:overflow-y-auto lg:rounded-lg lg:border lg:[box-shadow:var(--shadow-med)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                  <Text as="h2" type="large" weight="semibold">
                    At the pin
                  </Text>
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {scenarioName ?? fmtLatLng(point, 3)}
                  </Text>
                </div>
                <Button size="sm" variant="ghost" label="Clear pin" icon={<Icon icon={X} size="sm" />} onClick={clearPin} />
              </div>
              {decision.isError ? (
                <Banner
                  status="error"
                  title="No route for this spot"
                  description={errMsg(decision.error)}
                  endContent={<Button size="sm" label="Try again" onClick={() => void decision.refetch()} />}
                />
              ) : (
                <StrategyCompare decision={shownDecision} hospitals={hmap} loading={decision.isFetching} />
              )}
              {roadsNote && (
                <Text type="supporting" color="secondary">
                  {roadsNote}
                </Text>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
