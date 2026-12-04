// Ambulance crew (tablet, landscape): receive the case over the WebSocket, score RACE, see the live
// deterministic routing decision with its "why", take the vitals and send the sealed pre-alert.
// While the crew drives (to the patient, then to the hospital) the map takes the screen; on scene, the case does.
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { Dish } from '@lucasmarkes/hairline/react'
import { ClipboardList, ExternalLink, Map as MapIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import type { Case, CaseStatus, VitalSigns } from '../api/types'
import { AssistantButton, AssistantPanel } from '../components/ambulance/Assistant'
import { CaseRoutingOptions } from '../components/ambulance/CaseRoutingOptions'
import { DriveView } from '../components/ambulance/DriveView'
import { InlineError } from '../components/ambulance/InlineError'
import { PatientDetails } from '../components/ambulance/PatientDetails'
import { RaceForm } from '../components/ambulance/RaceForm'
import { SendPreAlert } from '../components/ambulance/SendPreAlert'
import { StatusBar } from '../components/ambulance/StatusBar'
import { useRace } from '../components/ambulance/useRace'
import { useUnitCases } from '../components/ambulance/useUnitCases'
import { Vitals } from '../components/ambulance/Vitals'
import { LiveState } from '../components/dispatch/ActiveCases'
import { FigureState, Pane, PaneSection } from '../components/ui/Pane'
import { useHospitalMap, useHospitals, useUnits } from '../hooks/useHospitals'
import { cx, fmtStatus } from '../lib/format'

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
  // One ambulance, one patient: the newest active case.
  const selected = cases[0] ?? null
  // A view the crew picks holds until the case moves on; then the view for the new step takes over.
  const step = selected ? `${selected.id}:${selected.status}` : ''
  const [picked, setPicked] = useState<{ step: string; view: View } | null>(null)
  const view = picked?.step === step ? picked.view : defaultView(selected?.status ?? 'dispatched')

  // Vitals per case, shared by the case page and the map's dialog.
  // shortcut: kept in this tab only (lost on reload) and not in the pre-alert, which the backend seals from the case;
  // add vitals to the case and the sealed payload to send them.
  const [vitals, setVitals] = useState<Record<string, VitalSigns>>({})
  const [vitalsOpen, setVitalsOpen] = useState(false)
  const caseVitals = (selected && vitals[selected.id]) || {}
  const setCaseVitals = (next: VitalSigns) => selected && setVitals((p) => ({ ...p, [selected.id]: next }))

  // The case assistant: its button sits in the action bar, its panel over the map and the case.
  const assistantId = useId()
  const assistantButton = useRef<HTMLButtonElement>(null)
  const [assistantOpen, setAssistantOpen] = useState(false)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-border bg-surface px-5">
        <span className="inline-flex items-center gap-2 py-2">
          <Text weight="semibold">{selected ? `Case ${selected.id}` : 'No case'}</Text>
          {selected && <Badge variant={selected.status === 'arrived' ? 'success' : 'info'} label={fmtStatus(selected.status)} />}
        </span>
        <div className="flex flex-wrap items-center gap-x-5 py-2">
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
        // Clipped: without it the case grid adds phantom scroll height, and the page scrolls past the action bar.
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Both stay mounted, so a half-scored RACE or typed vitals survive a look at the map. */}
          <DriveView key={`map:${selected.id}`} c={selected} unit={unit} isHidden={view !== 'map'} />
          <CaseWorkspace key={`case:${selected.id}`} c={selected} isHidden={view !== 'case'} vitals={caseVitals} onVitalsChange={setCaseVitals} />
          {/* Over both views, so the conversation survives a switch between map and case. */}
          <AssistantPanel
            key={`assistant:${selected.id}`}
            id={assistantId}
            c={selected}
            vitals={caseVitals}
            isOpen={assistantOpen}
            onClose={() => {
              setAssistantOpen(false)
              assistantButton.current?.focus()
            }}
          />
        </div>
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

      {selected && (
        <>
          <StatusBar
            c={selected}
            onVitals={view === 'map' ? () => setVitalsOpen(true) : undefined}
            assistant={<AssistantButton buttonRef={assistantButton} panelId={assistantId} isOpen={assistantOpen} onToggle={() => setAssistantOpen((o) => !o)} />}
          />
          <Dialog isOpen={vitalsOpen} onOpenChange={setVitalsOpen} purpose="form" width={560}>
            <Layout
              header={<DialogHeader title="Vitals" subtitle={`Case ${selected.id}`} onOpenChange={setVitalsOpen} />}
              content={
                <LayoutContent padding={5}>
                  <Vitals value={caseVitals} onChange={setCaseVitals} />
                </LayoutContent>
              }
              footer={
                <LayoutFooter hasDivider padding={4}>
                  <Button size="lg" width="100%" variant="primary" label="Done" onClick={() => setVitalsOpen(false)} />
                </LayoutFooter>
              }
            />
          </Dialog>
        </>
      )}
    </div>
  )
}

/** On scene: the patient on the left; RACE, vitals and the pre-alert on the right. Keyed by case id, so drafts reset per case. */
function CaseWorkspace({ c, isHidden, vitals, onVitalsChange }: { c: Case; isHidden: boolean; vitals: VitalSigns; onVitalsChange: (next: VitalSigns) => void }) {
  const hospitalsQuery = useHospitals()
  const hmap = useHospitalMap()
  const race = useRace(c)

  return (
    <div
      className={cx(
        isHidden ? 'hidden' : 'grid',
        'min-h-0 flex-1 auto-rows-max grid-cols-1 overflow-y-auto lg:auto-rows-auto lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:overflow-hidden',
      )}
    >
      <Pane title="Patient" className="border-b border-border lg:border-r lg:border-b-0">
        <PatientDetails c={c} race={race} />
      </Pane>

      <Pane title="Assessment">
        <div className="flex flex-col gap-6">
          <RaceForm race={race} caseId={c.id} />
          <PaneSection title="Vitals">
            <Vitals value={vitals} onChange={onVitalsChange} />
          </PaneSection>
          <PaneSection
            title="Pre-alert"
            aside={c.race_score === null ? <Badge variant="warning" label="Preliminary until RACE is scored" /> : <Badge label={`Based on RACE ${c.race_score}`} />}
          >
            {hospitalsQuery.isError && <InlineError tone="warn" error="Hospital list unavailable: names show as codes." />}
            <CaseRoutingOptions c={c} />
            {c.decision && (
              <Text as="p" color="secondary">
                {c.decision.explanation.join(' ')}
              </Text>
            )}
            <SendPreAlert c={c} hospitals={hospitalsQuery.data ?? []} hmap={hmap} />
          </PaneSection>
        </div>
      </Pane>
    </div>
  )
}
