// Ambulance (paramedic tablet, landscape): receive the case over the WebSocket, score RACE, see the live
// deterministic routing decision with its "why", tick off the protocol and send the sealed pre-alert.
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { Case, Hospital } from '../api/types'
import { TopBarSlot } from '../components/AppShell'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { Chip } from '../components/Chip'
import { EmptyState } from '../components/EmptyState'
import { InlineError } from '../components/InlineError'
import { LkwClock } from '../components/LkwClock'
import { StatusDot } from '../components/StatusDot'
import { StrategyCompare } from '../components/StrategyCompare'
import { CaseHeader } from '../components/ambulance/CaseHeader'
import { CasePicker } from '../components/ambulance/CasePicker'
import { MeasuresChecklist } from '../components/ambulance/MeasuresChecklist'
import { RaceForm } from '../components/ambulance/RaceForm'
import { RecommendationCard } from '../components/ambulance/RecommendationCard'
import { RouteMap } from '../components/ambulance/RouteMap'
import { SendPreAlert } from '../components/ambulance/SendPreAlert'
import { StatusBar } from '../components/ambulance/StatusBar'
import { useUnitCases } from '../components/ambulance/useUnitCases'
import { useHospitalMap, useHospitals, useUnits } from '../hooks/useHospitals'
import type { SocketInfo } from '../hooks/useSocket'

const shortUnitName = (name: string) => name.split(' (')[0]

function SocketBadge({ socket }: { socket: SocketInfo }) {
  const open = socket.state === 'open'
  return (
    <StatusDot
      state={open ? 'ok' : socket.state === 'idle' ? 'idle' : 'warn'}
      label={open ? 'Live' : socket.state === 'connecting' ? 'Connecting' : 'Reconnecting'}
      pulse={!open}
    />
  )
}

export default function AmbulancePage() {
  const { unitId = '' } = useParams()
  const units = useUnits()
  const unit = units.data?.find((u) => u.id === unitId)
  const unitName = unit ? shortUnitName(unit.name) : unitId
  const unknownUnit = units.isSuccess && !unit

  const { cases, isPending, error, refetch, socket, gone, dismissGone } = useUnitCases(unitId)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const selected = cases.find((c) => c.id === pickedId) ?? cases[0] ?? null

  return (
    <div className="flex h-full flex-col bg-surface">
      <TopBarSlot>
        <Chip tone="neutral" size="md">
          {unitName}
        </Chip>
        {selected && (
          <>
            <Chip tone="neutral" size="md" className="num">
              {selected.id}
            </Chip>
            <span className="hidden items-baseline gap-2 xl:flex">
              <span className="eyebrow">LKW</span>
              <LkwClock lkwIso={selected.lkw_iso} size="sm" bare />
            </span>
          </>
        )}
        <SocketBadge socket={socket} />
      </TopBarSlot>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1600px] space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="eyebrow">Ambulance unit</div>
              <h1 className="text-xl font-bold text-ink">{unitName}</h1>
            </div>
            {unknownUnit && <Chip tone="warn">Unknown unit id</Chip>}
          </div>

          {gone.map((g) => (
            <InlineError
              key={g.id}
              tone="warn"
              error={
                g.reason === 'erased'
                  ? `Case ${g.id} was erased (GDPR deletion). Its pre-alert is gone everywhere.`
                  : `Case ${g.id} was reassigned to another unit by dispatch.`
              }
              action={
                <Button size="sm" variant="ghost" onClick={() => dismissGone(g.id)}>
                  Dismiss
                </Button>
              }
            />
          ))}

          {error && (
            <InlineError
              error={error}
              action={
                <Button size="sm" variant="danger-outline" onClick={refetch}>
                  Retry
                </Button>
              }
            />
          )}

          {cases.length > 1 && <CasePicker cases={cases} selectedId={selected?.id ?? null} onSelect={setPickedId} />}

          {selected ? (
            <CaseWorkspace key={selected.id} c={selected} />
          ) : isPending ? (
            <EmptyState icon="⏳" title="Loading assigned cases…" />
          ) : (
            <EmptyState
              className="min-h-[50vh]"
              icon="🚑"
              title="Waiting for dispatch…"
              hint={
                <>
                  <span className="font-medium text-ink">{unitName}</span> receives its case here the moment dispatch
                  assigns it.{' '}
                  {error ? 'The backend is not reachable right now; this page reconnects automatically.' : null}
                </>
              }
              action={
                <Link to="/dispatch" className="font-mono text-xs text-primary hover:underline">
                  Open dispatch →
                </Link>
              }
            />
          )}
        </div>
      </div>

      {selected && <StatusBar c={selected} />}
    </div>
  )
}

/** Everything for one case. Keyed by case id so the RACE draft, checklist and pre-alert state reset per case. */
function CaseWorkspace({ c }: { c: Case }) {
  const hospitalsQuery = useHospitals()
  const hospitals: Hospital[] = hospitalsQuery.data ?? []
  const hmap = useHospitalMap()
  const [lkwOverride, setLkwOverride] = useState<string | null>(null)
  const lkwShown = lkwOverride ?? c.lkw_iso
  const preliminary = c.race_score === null

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <CaseHeader c={c} lkwIso={lkwShown} />
        <RaceForm c={c} lkwOverride={lkwOverride} onLkwOverride={setLkwOverride} />
      </div>

      <div className="min-w-0 space-y-4">
        <Card
          index={3}
          eyebrow="Routing decision"
          actions={
            preliminary ? (
              <Chip tone="warn">Preliminary · from dispatch</Chip>
            ) : (
              <Chip tone="primary" dot>
                Live · RACE {c.race_score}
              </Chip>
            )
          }
          padding="lg"
        >
          {hospitalsQuery.isError && (
            <InlineError className="mb-3" tone="warn" error="Hospital list unavailable: names show as ids." />
          )}
          {c.decision ? (
            <div className="space-y-4">
              <RecommendationCard decision={c.decision} hospitals={hmap} />
              <StrategyCompare decision={c.decision} hospitals={hmap} hideSaved />
              <RouteMap c={c} hospitals={hmap} />
            </div>
          ) : (
            <EmptyState
              icon="⇄"
              title="No routing decision yet"
              hint="The backend could not compute a route for this case yet. Enter RACE to trigger a new decision."
            />
          )}
        </Card>

        <Card
          index={4}
          eyebrow="Pre-alert"
          title="Encrypted hospital pre-alert"
          actions={
            c.prealert_hospital_id && (
              <Chip tone="secure" icon="🔒" title="Hospital the current pre-alert is sealed for">
                Sealed for {hmap[c.prealert_hospital_id]?.name ?? c.prealert_hospital_id}
              </Chip>
            )
          }
          padding="lg"
        >
          <SendPreAlert c={c} hospitals={hospitals} hmap={hmap} />
        </Card>

        <MeasuresChecklist index={5} />
      </div>
    </div>
  )
}
