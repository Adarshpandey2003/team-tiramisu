import type { ReactNode } from 'react'
import type { ExtractResponse, StrokeSigns } from '../../api/types'
import { cx, fmtRelative, fmtTime } from '../../lib/format'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { EmptyState } from '../EmptyState'
import { ModelBadge } from '../ModelBadge'

const SIGNS: { key: keyof StrokeSigns; label: string }[] = [
  { key: 'face', label: 'Face' },
  { key: 'arm', label: 'Arm' },
  { key: 'leg', label: 'Leg' },
  { key: 'speech', label: 'Speech' },
  { key: 'gaze', label: 'Gaze' },
  { key: 'vision', label: 'Vision' },
  { key: 'neglect', label: 'Neglect' },
]

const MIMIC_LABEL: Record<string, string> = {
  hypoglycaemia: 'Hypoglycaemia? check glucose',
  seizure: 'Seizure',
  migraine: 'Migraine',
  intoxication: 'Intoxication',
  head_trauma: 'Head trauma',
  syncope: 'Syncope',
}
const mimicLabel = (tag: string) => MIMIC_LABEL[tag] ?? tag.replace(/_/g, ' ')

function SignTile({ label, value }: { label: string; value: boolean | null }) {
  const tone =
    value === true
      ? 'border-critical/30 bg-critical-tint text-ink'
      : value === false
        ? 'border-secure/25 bg-secure-tint/60 text-ink-soft'
        : 'border-line bg-canvas text-ink-soft'
  const tag = value === true ? 'YES' : value === false ? 'NO' : 'UNK'
  const tagTone = value === true ? 'text-critical' : value === false ? 'text-secure' : 'text-ink-muted'
  return (
    <div className={cx('flex h-10 items-center justify-between rounded-card border px-3 text-sm', tone)}>
      <span>{label}</span>
      <span className={cx('font-mono text-[11px] font-semibold tracking-wider', tagTone)}>{tag}</span>
    </div>
  )
}

function Field({
  label,
  accent = 'primary',
  aside,
  children,
}: {
  label: string
  accent?: 'primary' | 'critical' | 'warn' | 'secure' | 'neutral'
  aside?: ReactNode
  children: ReactNode
}) {
  const border = {
    primary: 'border-l-primary',
    critical: 'border-l-critical',
    warn: 'border-l-warn',
    secure: 'border-l-secure',
    neutral: 'border-l-line-strong',
  }[accent]
  return (
    <div className={cx('rounded-card border border-l-4 border-line bg-canvas px-3 py-2', border)}>
      <div className="flex items-start justify-between gap-2">
        <div className="eyebrow text-ink-muted">{label}</div>
        {aside}
      </div>
      <div className="mt-0.5 min-w-0">{children}</div>
    </div>
  )
}

export interface ExtractionCardProps {
  result: ExtractResponse | null
  loading?: boolean
  pending?: boolean
  error?: string | null
  updatedAt?: number | null
  now?: number
  index?: number
  className?: string
}

/** What the LLM extracted from the call (the LLM only extracts; nothing here is a clinical decision). */
export function ExtractionCard({ result, loading, pending, error, updatedAt, now, index = 2, className }: ExtractionCardProps) {
  const ex = result?.extraction
  const status = loading ? (
    <Chip tone="primary" dot>
      updating…
    </Chip>
  ) : pending ? (
    <Chip tone="neutral" dot>
      waiting…
    </Chip>
  ) : null

  return (
    <Card
      index={index}
      eyebrow="Extracted fields"
      className={className}
      actions={
        <>
          {status}
          {result?.fast_positive && (
            <Chip tone="critical" variant="solid" title="At least one FAST sign (face, arm, speech) is positive">
              FAST positive
            </Chip>
          )}
        </>
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-xs text-critical">
          Extraction failed: {error}. {result ? 'Showing the last result.' : 'Retrying on the next transcript update.'}
        </p>
      )}

      {!ex ? (
        <EmptyState
          icon="⌁"
          title={loading ? 'Extracting…' : 'Nothing extracted yet'}
          hint="Stroke signs, last known well, age, anticoagulants and location appear a few seconds after the caller speaks."
        />
      ) : (
        <div className={cx('space-y-3 transition-opacity', loading && 'opacity-80')}>
          <div>
            <div className="eyebrow mb-2 text-ink-muted">FAST &amp; cortical signs</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {SIGNS.map((s) => (
                <SignTile key={s.key} label={s.label} value={ex.stroke_signs[s.key]} />
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            <Field
              label="Last known well"
              accent={result?.lkw_iso ? 'critical' : 'warn'}
              aside={
                <span className="flex gap-1">
                  {ex.wake_up_stroke && <Chip tone="warn">wake-up</Chip>}
                  {ex.onset_witnessed === true && <Chip tone="neutral">witnessed</Chip>}
                  {ex.onset_witnessed === false && !ex.wake_up_stroke && <Chip tone="warn">unwitnessed</Chip>}
                </span>
              }
            >
              {result?.lkw_iso ? (
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="num text-lg font-semibold text-ink">{fmtTime(result.lkw_iso)}</span>
                  <span className="num text-xs text-ink-soft">{fmtRelative(result.lkw_iso, now)}</span>
                </div>
              ) : (
                <div className="font-mono text-sm font-semibold text-warn-strong">unknown, ask</div>
              )}
              {ex.last_known_well && (
                <div className="truncate text-xs text-ink-muted" title={ex.last_known_well}>
                  „{ex.last_known_well}“
                </div>
              )}
            </Field>

            <div className="grid grid-cols-2 gap-2">
              <Field label="Age" accent={ex.age == null ? 'warn' : 'primary'}>
                {ex.age == null ? (
                  <span className="font-mono text-sm font-semibold text-warn-strong">unknown</span>
                ) : (
                  <span className="num text-lg font-semibold text-ink">{ex.age}</span>
                )}
              </Field>
              <Field
                label="Anticoagulants"
                accent={ex.anticoagulants === true ? 'critical' : ex.anticoagulants === false ? 'secure' : 'warn'}
              >
                <span
                  className={cx(
                    'font-mono text-sm font-semibold',
                    ex.anticoagulants === true
                      ? 'text-critical'
                      : ex.anticoagulants === false
                        ? 'text-secure'
                        : 'text-warn-strong',
                  )}
                >
                  {ex.anticoagulants === true ? 'yes' : ex.anticoagulants === false ? 'no' : 'unknown'}
                </span>
              </Field>
            </div>

            <Field label="Location (from call)" accent={ex.location_text || ex.location_query ? 'primary' : 'warn'}>
              {ex.location_query?.trim() && ex.location_query.trim() !== ex.location_text?.trim() ? (
                <>
                  <span className="text-[15px] text-ink">{ex.location_query}</span>
                  {ex.location_text && (
                    <div className="truncate text-xs text-ink-muted" title={ex.location_text}>
                      heard: „{ex.location_text}“
                    </div>
                  )}
                </>
              ) : ex.location_text ? (
                <span className="text-[15px] text-ink">{ex.location_text}</span>
              ) : (
                <span className="font-mono text-sm font-semibold text-warn-strong">not mentioned yet</span>
              )}
            </Field>

            <div
              className={cx(
                'flex flex-wrap items-center justify-between gap-2 rounded-card border px-3 py-2 text-sm',
                ex.stroke_mimic_hints.length ? 'border-warn/30 bg-warn-tint' : 'border-secure/25 bg-secure-tint',
              )}
            >
              <span className={ex.stroke_mimic_hints.length ? 'text-warn-strong' : 'text-secure'}>Stroke mimic hints</span>
              {ex.stroke_mimic_hints.length ? (
                <span className="flex flex-wrap gap-1">
                  {ex.stroke_mimic_hints.map((m) => (
                    <Chip key={m} tone="warn">
                      {mimicLabel(m)}
                    </Chip>
                  ))}
                </span>
              ) : (
                <span className="font-mono text-xs text-secure">none mentioned</span>
              )}
            </div>
          </div>
        </div>
      )}

      {result && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <ModelBadge health={result} showLatency />
          {updatedAt && <span className="num text-[11px] text-ink-muted">updated {fmtRelative(updatedAt, now)}</span>}
        </div>
      )}
    </Card>
  )
}
