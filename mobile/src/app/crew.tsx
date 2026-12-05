// RN rebuild of team-tiramisu/frontend/src/pages/Ambulance.tsx: receive the case over the WebSocket, score RACE, see
// the live deterministic routing decision with its "why", take the vitals and send the sealed pre-alert. While the
// crew drives the map takes the screen; on scene, the case does. Data: the web's useUnitCases / useRace, verbatim.
// App-only additions: "Start driving" (turn-by-turn navigation, components/nav) and the new-case alarm (src/alarm).
import { useKeepAwake } from 'expo-keep-awake'
import { router } from 'expo-router'
import { ClipboardList, Map as MapIcon, Navigation, Settings } from 'lucide-react-native'
import { useState } from 'react'
import { Modal, ScrollView, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AlarmPlayer } from '../alarm/AlarmPlayer'
import { NewCaseAlert } from '../alarm/NewCaseAlert'
import { useNewCaseAlarm } from '../alarm/useNewCaseAlarm'
import { AssistantButton, AssistantPanel } from '../components/ambulance/Assistant'
import { CaseRoutingOptions } from '../components/ambulance/CaseRoutingOptions'
import { DriveView } from '../components/ambulance/DriveView'
import { defaultDestination, NavigationScreen, type NavDestination } from '../components/nav/NavigationScreen'
import { PatientDetails } from '../components/ambulance/PatientDetails'
import { RaceForm } from '../components/ambulance/RaceForm'
import { SendPreAlert } from '../components/ambulance/SendPreAlert'
import { StatusBar } from '../components/ambulance/StatusBar'
import { Vitals } from '../components/ambulance/Vitals'
import { StrategyCompare } from '../components/StrategyCompare'
import { useSettings } from '../settings/SettingsProvider'
import type { Case, CaseStatus, VitalSigns } from '../shared/api/types'
import { InlineError } from '../shared/components/ambulance/InlineError'
import { useRace } from '../shared/components/ambulance/useRace'
import { useUnitCases } from '../shared/components/ambulance/useUnitCases'
import type { SocketState } from '../shared/hooks/useSocket'
import { useHospitalMap, useHospitals, useUnits } from '../shared/hooks/useHospitals'
import { fmtStatus } from '../shared/lib/format'
import { useTheme } from '../theme/tokens'
import { Badge } from '../ui/Badge'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Spinner, StatusDot } from '../ui/Misc'
import { Pane, PaneSection } from '../ui/Pane'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Text } from '../ui/Text'

const shortUnitName = (name: string) => name.split(' (')[0]

type View_ = 'map' | 'case'
/** Driving shows the map, standing still shows the case. */
const defaultView = (s: CaseStatus): View_ => (s === 'new' || s === 'dispatched' || s === 'transporting' ? 'map' : 'case')

/** The web's LiveState (dispatch/ActiveCases): is the case feed live? Spelled out, not colour only. */
function LiveState({ state }: { state: SocketState }) {
  const live = state === 'open'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <StatusDot variant={live ? 'success' : state === 'idle' ? 'neutral' : 'warning'} />
      <Text type="supporting" color="secondary">
        {live ? 'Live' : state === 'connecting' ? 'Connecting' : state === 'reconnecting' ? 'Reconnecting' : 'Offline'}
      </Text>
    </View>
  )
}

export default function CrewScreen() {
  // Signed in on the crew page: the screen stays on, so a new alert is seen at once.
  useKeepAwake('tib-crew')
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const { unitId } = useSettings()
  const units = useUnits()
  const unit = units.data?.find((u) => u.id === unitId)
  const unitName = unit ? shortUnitName(unit.name) : unitId
  const unknownUnit = units.isSuccess && !unit

  const { cases, isPending, error, refetch, socket, gone, dismissGone } = useUnitCases(unitId)
  // One ambulance, one patient: the newest active case (the crew may switch if the desk sent more than one).
  const [pickedCase, setPickedCase] = useState<string | null>(null)
  const selected = cases.find((x) => x.id === pickedCase) ?? cases[0] ?? null
  // A view the crew picks holds until the case moves on; then the view for the new step takes over.
  const step = selected ? `${selected.id}:${selected.status}` : ''
  const [picked, setPicked] = useState<{ step: string; view: View_ } | null>(null)
  const view = picked?.step === step ? picked.view : defaultView(selected?.status ?? 'dispatched')

  // Vitals per case, shared by the case page and the map's dialog. Memory only, not in the pre-alert (as on the web).
  const [vitals, setVitals] = useState<Record<string, VitalSigns>>({})
  const [vitalsOpen, setVitalsOpen] = useState(false)
  const caseVitals = (selected && vitals[selected.id]) || {}
  const setCaseVitals = (next: VitalSigns) => selected && setVitals((p) => ({ ...p, [selected.id]: next }))
  const [assistantOpen, setAssistantOpen] = useState(false)

  // "Start driving": full-screen navigation for one case (the case object stays live from the socket).
  const [nav, setNav] = useState<{ caseId: string; dest: NavDestination } | null>(null)
  const navCase = nav ? cases.find((x) => x.id === nav.caseId) ?? null : null
  const startDriving = (x: Case, dest = defaultDestination(x)) => setNav({ caseId: x.id, dest })

  // New case for this unit: alarm sound + vibration + full-screen alert, once per case id.
  const alarm = useNewCaseAlarm(unitId, cases, !isPending && !error)

  return (
    <View style={{ flex: 1, backgroundColor: c.body }}>
      <View style={{ paddingTop: insets.top + 6, paddingBottom: 8, paddingHorizontal: 12, backgroundColor: c.surface, borderBottomWidth: 1, borderColor: c.border, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text type="large" weight="semibold">
                {selected ? `Case ${selected.id}` : 'No case'}
              </Text>
              {selected && <Badge variant={selected.status === 'arrived' ? 'success' : 'info'} label={fmtStatus(selected.status)} />}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text type="supporting" color="secondary">
                {unitName}
              </Text>
              <LiveState state={socket.state} />
            </View>
          </View>
          {selected && <Button variant="primary" size="sm" icon={Navigation} label="Drive" onPress={() => startDriving(selected)} />}
          <Button variant="ghost" isIconOnly icon={Settings} label="Settings" onPress={() => router.push('/settings')} />
        </View>
        {selected && (
          <SegmentedControl
            label="Show"
            size="sm"
            value={view}
            onChange={(v) => setPicked({ step, view: v as View_ })}
            items={[
              { value: 'map', label: 'Map' },
              { value: 'case', label: 'Case' },
            ]}
          />
        )}
        {cases.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {cases.map((x) => (
              <Button key={x.id} size="sm" variant={x.id === selected?.id ? 'primary' : 'secondary'} label={`${x.id} · ${fmtStatus(x.status)}`} onPress={() => setPickedCase(x.id)} />
            ))}
          </ScrollView>
        )}
      </View>

      {(unknownUnit || gone.length > 0 || error) && (
        <View style={{ gap: 8, padding: 12, backgroundColor: c.surface, borderBottomWidth: 1, borderColor: c.border }}>
          {unknownUnit && <Banner status="warning" title={`${unitId} is not a known unit`} description="Choose your unit again in the settings." />}
          {gone.map((g) => (
            <InlineError
              key={g.id}
              tone="warn"
              error={g.reason === 'erased' ? `Case ${g.id} was erased (GDPR). Its pre-alert is gone everywhere.` : `Case ${g.id} was given to another unit by the call desk.`}
              action={<Button size="sm" variant="ghost" label="Dismiss" onPress={() => dismissGone(g.id)} />}
            />
          ))}
          {error && <InlineError error={error} action={<Button size="sm" label="Try again" onPress={refetch} />} />}
        </View>
      )}

      {selected ? (
        <View style={{ flex: 1 }}>
          {/* Both stay mounted, so a half-scored RACE or typed vitals survive a look at the map. */}
          <View style={{ flex: 1, display: view === 'map' ? 'flex' : 'none' }}>
            <DriveView key={`map:${selected.id}`} c={selected} unit={unit} />
            <View pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom: 44 }}>
              <Button variant="primary" size="lg" icon={Navigation} label="Start driving" onPress={() => startDriving(selected)} />
            </View>
          </View>
          <View style={{ flex: 1, display: view === 'case' ? 'flex' : 'none' }}>
            <CaseWorkspace key={`case:${selected.id}`} c={selected} vitals={caseVitals} onVitalsChange={setCaseVitals} />
          </View>
          {/* Mounted for the whole case, so the conversation survives closing the sheet. */}
          <AssistantPanel key={`assistant:${selected.id}`} c={selected} vitals={caseVitals} isOpen={assistantOpen} onClose={() => setAssistantOpen(false)} />
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
          {isPending ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Spinner label="Loading" />
              <Text color="secondary">Loading assigned cases</Text>
            </View>
          ) : (
            <>
              <Text type="display-3" align="center">
                Waiting for a case
              </Text>
              <Text color="secondary" align="center">
                {`${unitName} gets its case here the moment the call desk sends it.${error ? ' The backend is not reachable right now; this page reconnects by itself.' : ''}`}
              </Text>
            </>
          )}
        </View>
      )}

      {selected && (
        <>
          <StatusBar
            c={selected}
            onVitals={view === 'map' ? () => setVitalsOpen(true) : undefined}
            assistant={<AssistantButton isOpen={assistantOpen} onToggle={() => setAssistantOpen((o) => !o)} />}
          />
          <Modal visible={vitalsOpen} animationType="slide" onRequestClose={() => setVitalsOpen(false)}>
            <View style={{ flex: 1, backgroundColor: c.surface, paddingTop: insets.top }}>
              <View style={{ padding: 16 }}>
                <Text type="large" weight="semibold">
                  Vitals
                </Text>
                <Text color="secondary">Case {selected.id}</Text>
              </View>
              <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
                <Vitals value={caseVitals} onChange={setCaseVitals} />
              </ScrollView>
              <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, borderTopWidth: 1, borderColor: c.border }}>
                <Button size="lg" width="100%" variant="primary" label="Done" onPress={() => setVitalsOpen(false)} />
              </View>
            </View>
          </Modal>
        </>
      )}

      <Modal visible={!!navCase} animationType="slide" statusBarTranslucent onRequestClose={() => setNav(null)}>
        {navCase && nav && <NavigationScreen key={navCase.id} c={navCase} unit={unit} initial={nav.dest} onClose={() => setNav(null)} />}
      </Modal>

      <AlarmPlayer playing={alarm.ringing} />
      {alarm.alert && (
        <NewCaseAlert
          c={alarm.alert}
          unit={unit}
          waiting={alarm.waiting}
          ringing={alarm.ringing}
          onAcknowledge={() => alarm.acknowledge(alarm.alert!.id)}
          onStartDriving={() => {
            const x = alarm.alert!
            alarm.acknowledge(x.id)
            setPickedCase(x.id)
            startDriving(x, 'patient')
          }}
        />
      )}
    </View>
  )
}

/** On scene: the patient, then RACE, vitals, the route and the pre-alert (two columns on a tablet). Keyed by case id. */
function CaseWorkspace({ c, vitals, onVitalsChange }: { c: Case; vitals: VitalSigns; onVitalsChange: (next: VitalSigns) => void }) {
  const { c: col } = useTheme()
  const { width } = useWindowDimensions()
  const hospitalsQuery = useHospitals()
  const hmap = useHospitalMap()
  const race = useRace(c)
  const wide = width >= 900

  const patient = (
    <Pane title="Patient">
      <PatientDetails c={c} race={race} />
    </Pane>
  )
  const assessment = (
    <Pane title="Assessment">
      <RaceForm race={race} caseId={c.id} />
      <PaneSection title="Vitals">
        <Vitals value={vitals} onChange={onVitalsChange} />
      </PaneSection>
      <PaneSection title="Route">
        <StrategyCompare decision={c.decision} hospitals={hmap} emptyText="No routing decision yet: it appears once the case has a location." />
      </PaneSection>
      <PaneSection title="Pre-alert" aside={c.race_score === null ? <Badge variant="warning" label="Preliminary until RACE is scored" /> : <Badge label={`Based on RACE ${c.race_score}`} />}>
        {hospitalsQuery.isError && <InlineError tone="warn" error="Hospital list unavailable: names show as codes." />}
        <CaseRoutingOptions c={c} />
        <SendPreAlert c={c} hospitals={hospitalsQuery.data ?? []} hmap={hmap} />
      </PaneSection>
    </Pane>
  )

  if (wide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <ScrollView style={{ flex: 2, borderRightWidth: 1, borderColor: col.border }} keyboardShouldPersistTaps="handled">
          {patient}
        </ScrollView>
        <ScrollView style={{ flex: 3 }} keyboardShouldPersistTaps="handled">
          {assessment}
        </ScrollView>
      </View>
    )
  }
  return (
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
      {patient}
      {assessment}
    </ScrollView>
  )
}
