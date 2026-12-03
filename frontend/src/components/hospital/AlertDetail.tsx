import type { ReactNode } from 'react'
import type { Unit } from '../../api/client'
import type { Hospital, PrealertPayload, RelayRecord } from '../../api/types'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { Eyebrow } from '../Eyebrow'
import { LkwClock } from '../LkwClock'
import { RaceGauge } from '../RaceGauge'
import { cx, fmtRelative, fmtStrategy, fmtTime, truncateMiddle } from '../../lib/format'
import { headline, prepChecklist } from './checklist'
import { EtaCountdown } from './EtaCountdown'
import { PrepChecklist } from './PrepChecklist'
import { StatusButtons, type HospitalStatusEvent } from './StatusButtons'
import type { CaseLocalState, ChecklistKey } from './useCaseLocalState'

export interface AlertDetailProps {
  record: RelayRecord
  payload: PrealertPayload
  hospital: Hospital | undefined
  unit: Unit | undefined
  local: CaseLocalState
  now: number
  onToggleCheck: (key: ChecklistKey) => void
  onStatus: (event: HospitalStatusEvent) => void
  pendingEvent: HospitalStatusEvent | null
  statusError: string | null
}

function Field({ label, children, tone }: { label: string; children: ReactNode; tone?: 'primary' | 'warn' }) {
  return (
    <div
      className={cx(
        'rounded-card border px-4 py-3',
        tone === 'primary'
          ? 'border-primary/30 bg-primary-tint'
          : tone === 'warn'
            ? 'border-warn/30 bg-warn-tint'
            : 'border-line bg-surface',
      )}
    >
      <div
        className={cx(
          'text-xs',
          tone === 'primary' ? 'text-primary' : tone === 'warn' ? 'text-warn-strong' : 'text-ink-soft',
        )}
      >
        {label}
      </div>
      <div
        className={cx(
          'num mt-1 text-lg font-semibold',
          tone === 'primary' ? 'text-primary' : tone === 'warn' ? 'text-warn-strong' : 'text-ink',
        )}
      >
        {children}
      </div>
    </div>
  )
}

const yesNo = (v: boolean | null) => (v === null ? 'Unknown' : v ? 'Yes' : 'No')

/** Full view of one decrypted pre-alert: ETA, RACE, minimised triage payload, preparation, milestones. */
export function AlertDetail({
  record,
  payload: p,
  hospital,
  unit,
  local,
  now,
  onToggleCheck,
  onStatus,
  pendingEvent,
  statusError,
}: AlertDetailProps) {
  const items = prepChecklist(p, hospital, now)
  const statusTimes = local.status
  return (
    <Card padding="lg" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="min-w-0">
          <div className="eyebrow">Estimated time of arrival</div>
          <EtaCountdown etaIso={p.eta_iso} arrivedAt={statusTimes.arrived} now={now} size="xl" className="mt-2" />
          <div className="mt-3 flex flex-wrap gap-2">
            {p.lvo_suspected ? (
              <Chip tone="critical" variant="solid" dot>
                LVO-Verdacht
              </Chip>
            ) : (
              <Chip tone="neutral">No LVO signs</Chip>
            )}
            {statusTimes.transporting && <Chip tone="primary">Transporting since {fmtTime(statusTimes.transporting)}</Chip>}
            {statusTimes.closed && <Chip tone="neutral">Case closed</Chip>}
          </div>
        </div>
        <div className="flex flex-col items-center gap-2">
          <RaceGauge score={p.race} size={132} />
          <p className="max-w-60 text-center text-xs text-ink-soft">{headline(p, hospital)}</p>
        </div>
      </div>

      <div className="border-t border-line pt-5">
        <Eyebrow>Clinical triage payload</Eyebrow>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="rounded-card border border-line bg-surface px-4 py-3 sm:col-span-3">
            <LkwClock lkwIso={p.last_known_well} size="md" now={now} />
          </div>
          <Field label="Anticoagulants" tone={p.anticoagulants !== false ? 'warn' : undefined}>
            {yesNo(p.anticoagulants)}
          </Field>
          <Field label="Age band">{p.age_band ?? 'Unknown'}</Field>
          <Field label="Strategy" tone="primary">
            {fmtStrategy(p.strategy)}
          </Field>
          <div className="sm:col-span-3">
            <Field label="Dispatched unit">
              {p.unit_id ?? '–'}
              {unit && <span className="ml-2 font-sans text-sm font-normal text-ink-soft">{unit.name}</span>}
            </Field>
          </div>
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-card border border-secure/30 bg-secure-tint px-4 py-3 text-sm text-secure-strong">
        <span aria-hidden className="mt-px">
          🛡
        </span>
        <div>
          <p className="font-medium">Minimised payload: no name, no address, no exact position.</p>
          <p className="mt-0.5 text-xs text-secure">
            Decrypted in this browser · sealed {fmtRelative(record.created_at, now)} · relay row expires{' '}
            {fmtRelative(record.expires_at, now)}
            {record.digest && (
              <>
                {' '}
                · ledger digest <span className="num">{truncateMiddle(record.digest, 8, 4)}</span>
              </>
            )}
          </p>
        </div>
      </div>

      <div>
        <Eyebrow>Stroke team preparation</Eyebrow>
        <div className="mt-3">
          <PrepChecklist items={items} checked={local.checklist} onToggle={onToggleCheck} />
        </div>
      </div>

      <div className="border-t border-line pt-5">
        <StatusButtons
          status={statusTimes}
          pendingEvent={pendingEvent}
          error={statusError}
          onEvent={onStatus}
          canGroin={hospital?.thrombectomy !== false}
        />
      </div>
    </Card>
  )
}
