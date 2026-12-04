// Ambulance crew (tablet, landscape): receive the case over the WebSocket, score RACE, see the live
// deterministic routing decision with its "why", tick off the protocol and send the sealed pre-alert.
// While the crew drives (to the patient, then to the hospital) the map takes the screen; on scene, the case does.
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { Text } from '@astryxdesign/core/Text'
import { Dish } from '@lucasmarkes/hairline/react'
import { ClipboardList, ExternalLink, Map as MapIcon } from 'lucide-react'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import type { Case, CaseStatus, Hospital } from '../api/types'
import { LkwClock } from '../components/LkwClock'
import { StrategyCompare } from '../components/StrategyCompare'
import { CaseHeader } from '../components/ambulance/CaseHeader'
import { CaseRoutingOptions } from '../components/ambulance/CaseRoutingOptions'
import { DriveView } from '../components/ambulance/DriveView'
import { InlineError } from '../components/ambulance/InlineError'
import { MeasuresChecklist } from '../components/ambulance/MeasuresChecklist'
import { RaceForm } from '../components/ambulance/RaceForm'
import { RouteMap } from '../components/ambulance/RouteMap'
import { SendPreAlert } from '../components/ambulance/SendPreAlert'
import { StatusBar } from '../components/ambulance/StatusBar'
import { useUnitCases } from '../components/ambulance/useUnitCases'
import { LiveState } from '../components/dispatch/ActiveCases'
import { FigureState, Pane, PaneSection } from '../components/ui/Pane'
import { useHospitalMap, useHospitals, useUnits } from '../hooks/useHospitals'
import { cx, fmtStatus, fmtTime } from '../lib/format'

const shortUnitName = (name: string) => name.split(' (')[0]

type View = 'map' | 'case'
/** Driving shows the map, standing still shows the case. */
const defaultView = (s: CaseStatus): View => (s === 'new' || s === 'dispatched' || s === 'transporting' ? 'map' : 'case')

export default function AmbulancePage() {
  const { unitId = '' } = useParams()
  const units = useUnits()
  const unit = units.data?.find((u) => u.id === unitId)
  const unitName = unit ? shortUnitName(unit.name) : unitId
  const unknownUnit = units.isSuccess && !unit

  const { cases, isPending, error, refetch, socket, gone, dismissGone } = useUnitCases(unitId)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const selected = cases.find((c) => c.id === pickedId) ?? cases[0] ?? null
  // A view the crew picks holds until the case moves on; then the view for the new step takes over.
  const step = selected ? `${selected.id}:${selected.status}` : ''
  const [picked, setPicked] = useState<{ step: string; view: View } | null>(null)
  const view = picked?.step === step ? picked.view : defaultView(selected?.status ?? 'dispatched')

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-border bg-surface px-5">
        {cases.length > 1 ? (
          <TabList role="tablist" value={selected?.id ?? ''} onChange={setPickedId}>
            {cases.map((c) => (
              <Tab
                key={c.id}
                value={c.id}
                label={`${c.location.text?.split(',')[0] || c.id}, ${fmtTime(c.timestamps.dispatched ?? c.timestamps.call)}`}
                panelId="tib-amb-case"
              />
            ))}
          </TabList>
        ) : (
          <span className="inline-flex items-center gap-2 py-2">
            <Text weight="semibold">{selected ? `Case ${selected.id}` : 'No case'}</Text>
            {selected && <Badge variant={selected.status === 'arrived' ? 'success' : 'info'} label={fmtStatus(selected.status)} />}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-x-5 py-2">
          {selected && (
            <span className="inline-flex items-baseline gap-2">
              <Text type="supporting" color="secondary">
                Since last known well
              </Text>
              {selected.lkw_iso ? (
                <LkwClock lkwIso={selected.lkw_iso} size="sm" bare />
              ) : (
                <Text type="supporting" weight="semibold">
                  unknown
                </Text>
              )}
            </span>
          )}
          <LiveState live={socket.state === 'open'} state={socket.state} />
          {selected && (
            <SegmentedControl label="Show" size="sm" value={view} onChange={(v) => setPicked({ step, view: v as View })}>
              <SegmentedControlItem value="map" label="Map" icon={<Icon icon={MapIcon} size="sm" />} />
              <SegmentedControlItem value="case" label="Case" icon={<Icon icon={ClipboardList} size="sm" />} />
            </SegmentedControl>
          )}
        </div>
      </div>

      {(unknownUnit || gone.length > 0 || error) && (
        <div className="flex flex-col gap-2 border-b border-border bg-surface px-5 py-3">
          {unknownUnit && <Banner status="warning" title={`${unitId} is not a known unit`} description="Check the unit id in the address." />}
          {gone.map((g) => (
            <InlineError
              key={g.id}
              tone="warn"
              error={g.reason === 'erased' ? `Case ${g.id} was erased (GDPR). Its pre-alert is gone everywhere.` : `Case ${g.id} was given to another unit by the call desk.`}
              action={<Button size="sm" variant="ghost" label="Dismiss" onClick={() => dismissGone(g.id)} />}
            />
          ))}
          {error && <InlineError error={error} action={<Button size="sm" label="Try again" onClick={refetch} />} />}
        </div>
      )}

      {selected ? (
        <>
          {/* Both stay mounted, so a ticked checklist or a half-scored RACE survives a look at the map. */}
          <DriveView key={`map:${selected.id}`} c={selected} unit={unit} isHidden={view !== 'map'} />
          <CaseWorkspace key={`case:${selected.id}`} c={selected} isHidden={view !== 'case'} />
        </>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-surface p-6">
          {isPending ? (
            <span className="inline-flex items-center gap-2">
              <Spinner size="sm" aria-label="Loading" />
              <Text color="secondary">Loading assigned cases</Text>
            </span>
          ) : (
            <FigureState
              figure={Dish}
              play={socket.state === 'open'}
              title="Waiting for a case"
              description={`${unitName} gets its case here the moment the call desk sends it.${error ? ' The backend is not reachable right now; this page reconnects by itself.' : ''}`}
              actions={<Button variant="ghost" label="Open the call desk in a new tab" href="/dispatch" target="_blank" endContent={<Icon icon={ExternalLink} size="sm" />} />}
            />
          )}
        </div>
      )}

      {selected && <StatusBar c={selected} />}
    </div>
  )
}

/** Everything for one case. Keyed by case id so the RACE draft, checklist and pre-alert state reset per case. */
function CaseWorkspace({ c, isHidden }: { c: Case; isHidden: boolean }) {
  const hospitalsQuery = useHospitals()
  const hospitals: Hospital[] = hospitalsQuery.data ?? []
  const hmap = useHospitalMap()
  const [lkwOverride, setLkwOverride] = useState<string | null>(null)
  const lkwShown = lkwOverride ?? c.lkw_iso
  const preliminary = c.race_score === null

  return (
    <div
      id="tib-amb-case"
      className={cx(isHidden ? 'hidden' : 'grid', 'min-h-0 flex-1 auto-rows-max grid-cols-1 overflow-y-auto lg:auto-rows-auto lg:grid-cols-2 lg:overflow-hidden')}
    >
      <Pane title="Patient" className="border-b border-border lg:border-r lg:border-b-0">
        <div className="flex flex-col gap-6">
          <CaseHeader c={c} lkwIso={lkwShown} />
          <PaneSection title="RACE score">
            <RaceForm c={c} lkwOverride={lkwOverride} onLkwOverride={setLkwOverride} />
          </PaneSection>
          <PaneSection title="Protocol">
            <MeasuresChecklist />
          </PaneSection>
        </div>
      </Pane>

      <Pane
        title="Where to go"
        actions={preliminary ? <Badge variant="warning" label="Preliminary: score RACE to confirm" /> : <Badge label={`Updated with RACE ${c.race_score}`} />}
      >
        <div className="flex flex-col gap-6">
          {hospitalsQuery.isError && <InlineError tone="warn" error="Hospital list unavailable: names show as codes." />}
          <CaseRoutingOptions c={c} />
          {c.decision ? (
            <>
              <StrategyCompare decision={c.decision} hospitals={hmap} />
              <RouteMap c={c} hospitals={hmap} />
            </>
          ) : (
            <Text as="p" color="secondary">
              No routing decision yet. Score a RACE item to calculate one.
            </Text>
          )}
          <PaneSection title="Pre-alert to the hospital">
            <SendPreAlert c={c} hospitals={hospitals} hmap={hmap} />
          </PaneSection>
        </div>
      </Pane>
    </div>
  )
}
