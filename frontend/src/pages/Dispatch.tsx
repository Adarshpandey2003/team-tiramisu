// Dispatch (call taker): live call -> LLM extraction + ask-next -> incident pin -> preliminary routing
// -> create case & dispatch a unit -> live list of cases with erasure.
// Golden rule: the LLM only extracts fields; routing is the deterministic backend engine.

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { decide } from '../api/client'
import type { Case, DecideRequest } from '../api/types'
import { TopBarSlot } from '../components/AppShell'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { Chip } from '../components/Chip'
import { LkwClock } from '../components/LkwClock'
import { StrategyCompare } from '../components/StrategyCompare'
import { ActiveCases } from '../components/dispatch/ActiveCases'
import { AskNextList } from '../components/dispatch/AskNextList'
import { CallInput } from '../components/dispatch/CallInput'
import { DispatchPanel } from '../components/dispatch/DispatchPanel'
import { ExtractionCard } from '../components/dispatch/ExtractionCard'
import { IncidentMap } from '../components/dispatch/IncidentMap'
import { LocationPanel } from '../components/dispatch/LocationPanel'
import { PanelHeader } from '../components/dispatch/PanelHeader'
import { SttBadge } from '../components/dispatch/SttBadge'
import type { Highlight } from '../components/dispatch/TranscriptView'
import { useExtraction } from '../components/dispatch/useExtraction'
import { useIncidentLocation } from '../components/dispatch/useIncidentLocation'
import { useNow } from '../hooks/useNow'
import { useSpeech } from '../hooks/useSpeech'
import { minutesSince } from '../lib/format'
import { CALL_SCRIPTS, defaultCallInputMode, getScript, type CallInputMode } from '../stt'

/** Round LKW age to 5 min so the preliminary decision is not re-requested every tick. */
const lkwBucket = (lkwIso: string | null | undefined, now: number): number | null => {
  const m = minutesSince(lkwIso, now)
  return m == null ? null : Math.max(0, Math.round(m / 5) * 5)
}

export default function DispatchPage() {
  const speech = useSpeech()
  const [mode, setMode] = useState<CallInputMode>(defaultCallInputMode)
  const [scriptId, setScriptId] = useState(CALL_SCRIPTS[0]?.id ?? '')
  const [speed, setSpeed] = useState(1)
  const [typed, setTyped] = useState('')
  const [created, setCreated] = useState<Case | null>(null)
  const [callNo, setCallNo] = useState(1)

  const transcript = mode === 'text' ? typed : speech.transcript
  const finalCount = mode === 'text' ? 0 : speech.segments.length
  const extraction = useExtraction(transcript, finalCount)
  const res = extraction.data
  const now = useNow(30_000)

  // ---- incident location: geocoded from the call (auto) unless the call taker set it (manual) ----
  // A geocoded pin is a normal incident pin: it feeds the preliminary routing and the created case exactly like a click.
  const loc = useIncidentLocation(res?.extraction, !!created)
  const { incident } = loc

  // ---- preliminary routing (phase=dispatch, RACE unknown) ----
  const extractedLkw = res?.lkw_iso ?? null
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
          }
        : null,
    [incident, extractedLkw, extractedAnticoag, now],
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
  const { reset: resetLocation, setScript: setScriptLocation } = loc
  const newCall = useCallback(() => {
    resetSpeech()
    resetExtraction()
    setTyped('')
    resetLocation()
    setCreated(null)
    setCallNo((n) => n + 1)
  }, [resetSpeech, resetExtraction, resetLocation])

  const startReplay = () => {
    const script = getScript(scriptId)
    if (!script) return
    newCall()
    // Script coordinates are a provisional auto pin; a street/house-level geocode of the transcript replaces them.
    setScriptLocation(script.location)
    void speech.start('replay', { script, replay: { speed } })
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
    if (ex.age != null) out.push({ text: `${ex.age} Jahre`, tone: 'primary' }, { text: String(ex.age), tone: 'primary' })
    if (ex.last_known_well) out.push({ text: ex.last_known_well, tone: 'critical' })
    for (const part of (ex.location_text ?? '').split(',')) {
      if (part.trim().length >= 4) out.push({ text: part.trim(), tone: 'primary' })
    }
    return out
  }, [res])

  const listening = speech.status === 'listening' || speech.status === 'starting'
  const lkwIso = created?.lkw_iso ?? res?.lkw_iso ?? null

  return (
    <div className="mx-auto grid max-w-[1920px] grid-cols-1 gap-4 p-4 lg:grid-cols-2 xl:grid-cols-12">
      <TopBarSlot>
        {created ? (
          <Chip tone="primary">{created.id}</Chip>
        ) : (
          <Chip tone="neutral">Call #{callNo}</Chip>
        )}
        {(transcript || created) && (
          <span className="hidden items-center gap-1.5 rounded-card border border-critical/30 bg-critical-tint px-2 py-0.5 md:inline-flex">
            <span className="font-mono text-[11px] font-semibold text-critical">LKW</span>
            <LkwClock lkwIso={lkwIso} size="sm" bare />
          </span>
        )}
        <SttBadge mode={mode} isLocal={mode === 'browser' ? speech.isLocal : null} listening={listening} />
      </TopBarSlot>

      {/* 01 · call */}
      <Card
        padding="none"
        className="flex min-h-[560px] flex-col overflow-hidden lg:col-span-1 xl:col-span-4 xl:h-[calc(100dvh-48px-2rem)] xl:max-h-[1100px]"
      >
        <PanelHeader
          index={1}
          eyebrow="Call"
          actions={
            <>
              <span className="hidden font-mono text-[11px] text-ink-soft sm:inline">112 · Dispatch (synthetic)</span>
              <Button size="sm" variant="ghost" onClick={newCall} title="Clear transcript, fields and location">
                New call
              </Button>
            </>
          }
        />
        <CallInput
          className="flex-1"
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
      </Card>

      {/* 02 · extraction, 03 · ask next */}
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-1 xl:col-span-4">
        <ExtractionCard
          result={res}
          loading={extraction.loading}
          pending={extraction.pending}
          error={extraction.error}
          updatedAt={extraction.updatedAt}
          now={now}
        />
        <AskNextList
          items={res?.ask_next}
          suggestion={res?.extraction.suggested_next_question}
          hasResult={!!res}
        />
      </div>

      {/* 04 · map, 05 · preliminary routing, 06 · dispatch */}
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 xl:col-span-4">
        <IncidentMap
          incident={incident}
          decision={shownDecision}
          onPick={created ? undefined : loc.pickOnMap}
          emptyLabel={loc.geo.loading ? 'Locating…' : undefined}
          footer={<LocationPanel key={callNo} loc={loc} fixed={!!created} />}
        />
        <Card
          index={5}
          eyebrow="Preliminary routing"
          actions={
            <Chip tone="neutral" title="Dispatch phase: RACE not assessed yet, the crew re-decides on scene">
              RACE unknown
            </Chip>
          }
        >
          {decision.isError && incident && !created ? (
            <p role="alert" className="rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-xs text-critical">
              Routing unavailable: {(decision.error as Error).message}
            </p>
          ) : (
            <StrategyCompare
              decision={shownDecision}
              compact
              loading={!created && decision.isFetching}
            />
          )}
        </Card>
        <DispatchPanel
          key={callNo}
          incident={incident}
          extraction={res}
          created={created}
          onDispatched={setCreated}
          onNewCall={newCall}
        />
      </div>

      {/* 07 · cases */}
      <ActiveCases
        className="lg:col-span-2 xl:col-span-12"
        currentCaseId={created?.id}
        onErased={(id) => {
          // Erasing the current call's case also clears its transcript and fields from this screen.
          if (created?.id === id) newCall()
        }}
      />
    </div>
  )
}
