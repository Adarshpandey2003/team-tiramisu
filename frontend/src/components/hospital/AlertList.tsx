import type { Hospital, RelayRecord } from '../../api/types'
import { Button } from '../Button'
import { Chip } from '../Chip'
import { EmptyState } from '../EmptyState'
import { Eyebrow } from '../Eyebrow'
import { cx, fmtRelative, fmtStrategy } from '../../lib/format'
import type { AlertView } from './useDecryptedAlerts'
import type { CaseLocalState } from './useCaseLocalState'
import { EtaCountdown } from './EtaCountdown'
import { recordKey, sortRecords } from './records'

export interface AlertListProps {
  hospitalId: string
  records: RelayRecord[] | undefined
  isLoading: boolean
  error: string | null
  onRetry: () => void
  view: (r: RelayRecord) => AlertView
  local: (caseId: string) => CaseLocalState
  hospitals: Record<string, Hospital>
  selectedKey: string | null
  onSelect: (r: RelayRecord) => void
  /** Ciphertexts that arrived via WebSocket in the last few seconds (highlight). */
  fresh: ReadonlySet<string>
  onLoadKey: () => void
  now: number
}

export function AlertList(props: AlertListProps) {
  const { hospitalId, records, isLoading, error, onRetry, view } = props
  const sorted = records ? sortRecords(records, hospitalId) : []
  const views = sorted.map((r) => [r, view(r)] as const)
  const opened = views.filter(([, v]) => v.kind === 'open').length
  const locked = views.length - opened

  return (
    <section aria-label="Incoming pre-alerts" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <Eyebrow index={1}>Incoming pre-alerts</Eyebrow>
        {records && (
          <span className="num text-xs text-ink-soft">
            {opened} decrypted · {locked} locked
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-sm text-critical">
          <div className="flex items-center justify-between gap-3">
            <span>Pre-alerts could not be loaded: {error}</span>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </div>
          {records && <p className="mt-1 text-xs text-ink-soft">Showing the last known list.</p>}
        </div>
      )}

      {isLoading && !records ? (
        <div className="space-y-3" aria-busy>
          {[0, 1].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-card border border-line bg-surface" />
          ))}
        </div>
      ) : !records || sorted.length === 0 ? (
        !error && (
          <EmptyState
            icon="📭"
            title="No pre-alerts in the relay"
            hint="When an ambulance sends a pre-alert, it appears here live. Alerts for other hospitals show up locked."
          />
        )
      ) : (
        <ul className="space-y-3">
          {views.map(([r, v]) => (
            <li key={recordKey(r)}>
              {v.kind === 'open' ? (
                <OpenRow {...props} record={r} view={v} />
              ) : (
                <LockedRow {...props} record={r} view={v} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface RowProps extends AlertListProps {
  record: RelayRecord
}

function OpenRow({
  record,
  view,
  selectedKey,
  onSelect,
  local,
  fresh,
  now,
}: Omit<RowProps, 'view'> & { view: Extract<AlertView, { kind: 'open' }> }) {
  const p = view.payload
  const selected = selectedKey === recordKey(record)
  const lvo = p.lvo_suspected
  const arrivedAt = local(p.case_id).status.arrived
  return (
    <button
      type="button"
      onClick={() => onSelect(record)}
      aria-pressed={selected}
      className={cx(
        'block w-full rounded-card border bg-canvas px-4 py-3 text-left transition-colors',
        selected ? 'border-2 border-primary px-[15px] py-[11px]' : 'border-line hover:border-line-strong hover:bg-surface',
        fresh.has(recordKey(record)) && 'ring-4 ring-primary/20',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span aria-hidden className={cx('size-2 shrink-0 rounded-full', lvo ? 'bg-critical' : 'bg-ink-muted')} />
          <span className="num font-semibold text-ink">{p.case_id}</span>
          <Chip tone={lvo ? 'critical' : 'neutral'}>RACE {p.race ?? '–'}/9</Chip>
        </div>
        <EtaCountdown etaIso={p.eta_iso} arrivedAt={arrivedAt} now={now} />
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate text-ink-soft">
          <span className="num text-ink">{p.unit_id ?? 'Unit –'}</span>
          <span aria-hidden> · </span>
          {fmtStrategy(p.strategy)}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-secure">
          <span aria-hidden>🔓</span> Decrypted
        </span>
      </div>
    </button>
  )
}

function LockedRow({
  record,
  view,
  hospitals,
  hospitalId,
  onLoadKey,
  now,
}: Omit<RowProps, 'view'> & { view: AlertView }) {
  const ownRow = record.target_hospital_id === hospitalId
  const target = hospitals[record.target_hospital_id]?.name ?? record.target_hospital_id
  const label =
    view.kind === 'pending'
      ? 'Decrypting…'
      : view.kind === 'failed'
        ? 'Addressed to you · cannot open with the loaded key'
        : view.kind === 'nokey'
          ? 'Addressed to you · encrypted'
          : `Encrypted for ${target}`
  return (
    <div
      className={cx(
        'rounded-card border px-4 py-3',
        ownRow ? 'border-primary/40 bg-primary-tint/40' : 'border-line bg-surface',
        view.kind === 'failed' && 'border-critical/40 bg-critical-tint/50',
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <span className={cx('flex min-w-0 items-center gap-2 text-sm', ownRow ? 'text-ink' : 'text-ink-soft')}>
          <span aria-hidden>{view.kind === 'pending' ? '⏳' : '🔒'}</span>
          <span className="truncate">{label}</span>
        </span>
        <span className="eyebrow shrink-0 text-ink-muted">{ownRow ? fmtRelative(record.created_at, now) : 'Unreadable'}</span>
      </div>
      <p
        className="num mt-2 truncate text-[11px] text-ink-muted select-all"
        title="Sealed-box ciphertext (X25519 + XSalsa20-Poly1305)"
        aria-label="ciphertext"
      >
        {record.ciphertext_b64.slice(0, 96)}…
      </p>
      {view.kind === 'nokey' && (
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-ink-soft">
          <span>Load {hospitalId}'s key to read this alert.</span>
          <Button variant="secondary" size="sm" onClick={onLoadKey}>
            Load key
          </Button>
        </div>
      )}
      {!ownRow && (
        <p className="mt-1 text-[11px] text-ink-muted">
          Only {record.target_hospital_id}'s key can open it · received {fmtRelative(record.created_at, now)}
        </p>
      )}
    </div>
  )
}
