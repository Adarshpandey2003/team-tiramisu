// Call desk: live call -> the model extracts fields + what to ask next -> incident pin -> preliminary routing
// -> create the case and send the nearest ambulance -> every case, live, with erasure.
// Golden rule: the language model only extracts fields; routing is the deterministic backend engine.

import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Selector } from '@astryxdesign/core/Selector'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { Text } from '@astryxdesign/core/Text'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { decide } from '../api/client'
import type { Case, DecideRequest, Scenario } from '../api/types'
import { LkwClock } from '../components/LkwClock'
import { DEFAULT_ROUTING, RoutingOptionsControl, toCaseOptions, toDecideFields, type RoutingChoice } from '../components/RoutingOptionsControl'
import { StrategyCompare } from '../components/StrategyCompare'
import { ActiveCases, useLiveCases } from '../components/dispatch/ActiveCases'
import { AskNextList } from '../components/dispatch/AskNextList'
import { CallInput } from '../components/dispatch/CallInput'
import { DispatchAction, DispatchDetails, useDispatchForm, type CasePreset } from '../components/dispatch/DispatchPanel'
import { ExtractionCard, ExtractionStatus } from '../components/dispatch/ExtractionCard'
import { IncidentMap } from '../components/dispatch/IncidentMap'
import { LocationPanel } from '../components/dispatch/LocationPanel'
import { SttBadge } from '../components/dispatch/SttBadge'
import type { Highlight } from '../components/dispatch/TranscriptView'
import { useExtraction } from '../components/dispatch/useExtraction'
import { useIncidentLocation } from '../components/dispatch/useIncidentLocation'
import { Group, Pane } from '../components/ui/Pane'
import { useScenarios } from '../hooks/useHospitals'
import { useNow } from '../hooks/useNow'
import { useSpeech } from '../hooks/useSpeech'
import { minutesSince } from '../lib/format'
import { CALL_SCRIPTS, defaultCallInputMode, getScript, type CallInputMode } from '../stt'

type View = 'call' | 'cases'

/** Round LKW age to 5 min so the preliminary decision is not re-requested every tick. */
const lkwBucket = (lkwIso: string | null | undefined, now: number): number | null => {
  const m = minutesSince(lkwIso, now)
  return m == null ? null : Math.max(0, Math.round(m / 5) * 5)
}

export default function DispatchPage() {
  const speech = useSpeech()
  const [view, setView] = useState<View>('call')
  const [mode, setMode] = useState<CallInputMode>(defaultCallInputMode)
  const [scriptId, setScriptId] = useState(CALL_SCRIPTS[0]?.id ?? '')
  const [speed, setSpeed] = useState(1)
  const [typed, setTyped] = useState('')
  const [routing, setRouting] = useState<RoutingChoice>(DEFAULT_ROUTING)
  const [preset, setPreset] = useState<CasePreset | null>(null)
  const [created, setCreated] = useState<Case | null>(null)
  const [callNo, setCallNo] = useState(1)

  const transcript = mode === 'text' ? typed : speech.transcript
  const finalCount = mode === 'text' ? 0 : speech.segments.length
  const extraction = useExtraction(transcript, finalCount)
  const res = extraction.data
  const now = useNow(30_000)
  const live = useLiveCases()
  const scenarios = useScenarios(routing.profile)

  // ---- incident location: found from the address in the call (auto) unless the call taker set it (manual) ----
  const loc = useIncidentLocation(res?.extraction, !!created)
  const { incident } = loc
  const form = useDispatchForm({ incident, extraction: res, onDispatched: setCreated, routing: toCaseOptions(routing), preset })

  // ---- preliminary routing (phase=dispatch, RACE unknown) ----
  const extractedLkw = res?.lkw_iso ?? preset?.lkw_iso ?? null
  const extractedAnticoag = res?.extraction.anticoagulants ?? null
  const decideReq = useMemo<DecideRequest | null>(
    () =>
      incident
        ? {
            lat: Number(incident.lat.toFixed(5)),
            lng: Number(incident.lng.toFixed(5)),
            race: null,
            lkw_minutes_ago: lkwBucket(extractedLkw, now),
            anticoagulants: extractedAnticoag,
            phase: 'dispatch',
            include_geometry: false,
            response_min: preset?.response_min ?? null,
            ...toDecideFields(routing),
          }
        : null,
    [incident, extractedLkw, extractedAnticoag, now, preset, routing],
  )
  const decision = useQuery({
    queryKey: ['dispatch-decide', decideReq],
    queryFn: ({ signal }) => decide(decideReq!, signal),
    enabled: decideReq !== null,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })
  const shownDecision = created?.decision ?? (incident ? decision.data : null)

  // ---- call lifecycle ----
  const { reset: resetSpeech } = speech
  const { reset: resetExtraction } = extraction
  const { reset: resetForm } = form
  const { reset: resetLocation, setScript: setScriptLocation } = loc
  const newCall = useCallback(() => {
    resetSpeech()
    resetExtraction()
    resetForm()
    resetLocation()
    setTyped('')
    setPreset(null)
    setCreated(null)
    setCallNo((n) => n + 1)
    setView('call')
  }, [resetSpeech, resetExtraction, resetForm, resetLocation])

  const startReplay = () => {
    const script = getScript(scriptId)
    if (!script) return
    newCall()
    // Script coordinates are a provisional pin; a street- or house-level match for the transcript replaces them.
    setScriptLocation(script.location)
    void speech.start('replay', { script, replay: { speed } })
  }

  /** Handout SHOW case as a new call: pin, last known well, response time and helicopter; RACE follows on scene. */
  const loadShowCase = (s: Scenario) => {
    newCall()
    const lkwToCall = s.lkw_to_call_min ?? null
    setPreset({
      scenarioId: s.id,
      lkw_iso: lkwToCall == null ? null : new Date(Date.now() - lkwToCall * 60_000).toISOString(),
      response_min: s.response_min ?? null,
      address_text: s.nearest_town ?? null,
    })
    setRouting((r) => ({ ...r, helicopter: s.helicopter_available ?? false }))
    setScriptLocation({ lat: s.lat, lng: s.lng, text: `${s.id}, near ${s.nearest_town ?? 'Saxony-Anhalt'}` })
  }

  const startMic = () => {
    if (created) newCall()
    void speech.start(mode === 'whisper' ? 'whisper' : 'browser')
  }

  const changeMode = (next: CallInputMode) => {
    if (next === mode) return
    if (speech.status === 'listening' || speech.status === 'starting') speech.stop()
    if (next === 'text' && !typed.trim() && speech.transcript) setTyped(speech.transcript)
    setMode(next)
  }

  const highlights = useMemo<Highlight[]>(() => {
    const ex = res?.extraction
    if (!ex) return []
    const out: Highlight[] = []
    if (ex.age != null) out.push({ text: `${ex.age} years old`, tone: 'primary' }, { text: String(ex.age), tone: 'primary' })
    if (ex.last_known_well) out.push({ text: ex.last_known_well, tone: 'critical' })
    for (const part of (ex.location_text ?? '').split(',')) {
      if (part.trim().length >= 4) out.push({ text: part.trim(), tone: 'primary' })
    }
    return out
  }, [res])

  const lkwIso = created?.lkw_iso ?? res?.lkw_iso ?? preset?.lkw_iso ?? null
  const inCall = !!(transcript || created || preset)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-6 border-b border-border bg-surface px-5">
        <TabList role="tablist" value={view} onChange={(v) => setView(v as View)}>
          <Tab value="call" label="Current call" panelId="tib-dispatch-call" />
          <Tab value="cases" label="Cases" panelId="tib-dispatch-cases" endContent={live.cases.isSuccess ? <Badge label={String(live.open)} /> : undefined} />
        </TabList>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 py-2">
          {inCall && (
            <span className="inline-flex items-baseline gap-2">
              <Text type="supporting" color="secondary">
                Since last known well
              </Text>
              {lkwIso ? (
                <LkwClock lkwIso={lkwIso} size="sm" bare />
              ) : (
                <Text type="supporting" weight="semibold">
                  not known yet
                </Text>
              )}
            </span>
          )}
          <Text type="supporting" color="secondary">
            {created ? `Case ${created.id}` : `Call ${callNo}`}
          </Text>
          <div className="w-56">
            <Selector
              label="Load a SHOW case"
              isLabelHidden
              placeholder="Load a SHOW case"
              value={preset?.scenarioId}
              options={(scenarios.data ?? []).map((s) => ({
                value: s.id,
                label: s.name,
                description: [s.nearest_town, `RACE ${s.race}`, s.helicopter_available ? 'helicopter' : null, s.onset_known === false ? 'wake-up' : null]
                  .filter(Boolean)
                  .join(', '),
              }))}
              onChange={(id) => {
                const s = scenarios.data?.find((x) => x.id === id)
                if (s) loadShowCase(s)
              }}
              isLoading={scenarios.isPending}
              isDisabled={scenarios.isError || speech.status === 'listening'}
              disabledMessage="Handout cases are unavailable while the backend is offline"
              size="sm"
              width="100%"
            />
          </div>
          <Button label="New call" size="sm" onClick={newCall} isDisabled={!inCall && !incident} />
        </div>
      </div>

      {view === 'cases' ? (
        <div id="tib-dispatch-cases" role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
          <ActiveCases
            data={live}
            currentCaseId={created?.id}
            onErased={(id) => {
              // Erasing the current call's case also clears its transcript and fields from this screen.
              if (created?.id === id) newCall()
            }}
          />
        </div>
      ) : (
        <div
          id="tib-dispatch-call"
          role="tabpanel"
          className="grid min-h-0 flex-1 auto-rows-max grid-cols-1 overflow-y-auto xl:auto-rows-auto lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)] xl:overflow-hidden"
        >
          <Pane
            title="Call"
            actions={<SttBadge mode={mode} isLocal={mode === 'browser' ? speech.isLocal : null} />}
            flush
            className="min-h-[600px] border-b border-border lg:border-r xl:min-h-0 xl:border-b-0"
          >
            <CallInput
              className="min-h-0 flex-1"
              mode={mode}
              onModeChange={changeMode}
              speech={speech}
              scripts={CALL_SCRIPTS}
              scriptId={scriptId}
              onScriptChange={setScriptId}
              speed={speed}
              onSpeedChange={setSpeed}
              onStartReplay={startReplay}
              onStartMic={startMic}
              typed={typed}
              onTypedChange={setTyped}
              onAnalyseNow={extraction.runNow}
              analysing={extraction.loading}
              highlights={highlights}
            />
          </Pane>

          <div className="flex min-h-0 min-w-0 flex-col border-b border-border xl:border-r xl:border-b-0">
            <Pane title="Ask next" className="shrink-0" bodyClassName="xl:max-h-[42vh]">
              <AskNextList items={res?.ask_next} suggestion={res?.extraction.suggested_next_question} hasResult={!!res} />
            </Pane>
            <Pane
              title="What we know"
              actions={<ExtractionStatus loading={extraction.loading} pending={extraction.pending} />}
              className="min-h-0 flex-1 border-t border-border"
            >
              <ExtractionCard result={res} error={extraction.error} updatedAt={extraction.updatedAt} now={now} />
            </Pane>
          </div>

          <Pane
            title="Location and ambulance"
            className="lg:col-span-2 xl:col-span-1"
            footer={<DispatchAction form={form} created={created} onNewCall={newCall} />}
          >
            <div className="flex flex-col gap-6">
              <IncidentMap
                incident={incident}
                decision={shownDecision}
                onPick={created ? undefined : loc.pickOnMap}
                emptyLabel={loc.geo.loading ? 'Locating' : undefined}
                footer={<LocationPanel key={callNo} loc={loc} fixed={!!created} />}
              />
              <Group label="If the crew confirms a stroke" aside={<Badge label="RACE not scored yet" />}>
                <RoutingOptionsControl compact value={routing} onChange={setRouting} isDisabled={!!created} />
                {decision.isError && incident && !created ? (
                  <Banner status="error" title="Routing is unavailable" description={(decision.error as Error).message} />
                ) : (
                  <StrategyCompare
                    decision={shownDecision}
                    compact
                    loading={!created && decision.isFetching}
                    emptyText="Set the location to see which hospital the patient would likely go to."
                  />
                )}
              </Group>
              <DispatchDetails form={form} locked={!!created} />
            </div>
          </Pane>
        </div>
      )}
    </div>
  )
}
