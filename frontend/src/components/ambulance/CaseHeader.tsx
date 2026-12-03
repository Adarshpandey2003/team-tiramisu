import type { Case, StrokeSigns } from '../../api/types'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { LkwClock } from '../LkwClock'
import { Timeline } from '../Timeline'
import { caseTimelineStep, fmtStatus, fmtTime } from '../../lib/format'
import { fmtLatLng } from '../../lib/geo'

const SIGN_LABELS: Record<keyof StrokeSigns, string> = {
  face: 'Face',
  arm: 'Arm',
  leg: 'Leg',
  speech: 'Speech',
  gaze: 'Gaze',
  vision: 'Vision',
  neglect: 'Neglect',
}

const anticoagLabel = (v: boolean | null) => (v === true ? 'Yes' : v === false ? 'No' : 'Unknown')

/** Case id, incident location, crew-only address + callback, the LKW clock and the case timeline. */
export function CaseHeader({ c, lkwIso }: { c: Case; lkwIso: string | null }) {
  const reported = c.extraction
    ? (Object.keys(SIGN_LABELS) as (keyof StrokeSigns)[]).filter((k) => c.extraction?.stroke_signs[k] === true)
    : []
  const locationText = c.location.text?.trim() || fmtLatLng([c.location.lat, c.location.lng])

  return (
    <Card
      index={1}
      eyebrow="Case"
      title={<span className="num text-xl">{c.id}</span>}
      actions={
        <>
          <Chip tone={c.status === 'arrived' ? 'secure' : 'primary'} size="md" dot>
            {fmtStatus(c.status)}
          </Chip>
        </>
      }
      padding="lg"
    >
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="eyebrow">Incident location</dt>
            <dd className="mt-0.5 text-base font-medium text-ink">📍 {locationText}</dd>
          </div>
          <div className="rounded-card border border-line bg-surface p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="eyebrow">Crew only</span>
              <span className="font-mono text-[10px] text-ink-muted">not shared with the hospital</span>
            </div>
            <dd className="mt-1.5 text-ink">
              {c.address_text?.trim() || <span className="text-ink-muted">No address given</span>}
            </dd>
            <dd className="mt-1">
              {c.callback_number ? (
                <a href={`tel:${c.callback_number.replace(/[^\d+]/g, '')}`} className="num text-base font-semibold text-primary underline-offset-2 hover:underline">
                  ☎ {c.callback_number}
                </a>
              ) : (
                <span className="text-ink-muted">No callback number</span>
              )}
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-ink-soft">
            <span>
              Age <span className="num text-ink">{c.age ?? '–'}</span>
            </span>
            <span>
              Anticoagulants <span className="font-medium text-ink">{anticoagLabel(c.anticoagulants)}</span>
            </span>
            <span>
              Dispatched <span className="num text-ink">{fmtTime(c.timestamps.dispatched)}</span>
            </span>
          </div>
          {reported.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-ink-soft">Reported by caller:</span>
              {reported.map((k) => (
                <Chip key={k} tone="warn">
                  {SIGN_LABELS[k]}
                </Chip>
              ))}
            </div>
          )}
        </dl>
        <div className="min-w-0">
          <LkwClock lkwIso={lkwIso} size="lg" />
        </div>
      </div>
      <Timeline
        className="mt-5"
        compact
        active={caseTimelineStep(c)}
        times={{
          onset: lkwIso,
          call: c.timestamps.call,
          on_scene: c.timestamps.on_scene,
          routing: c.timestamps.prealert,
          door: c.timestamps.arrived,
          treatment: c.timestamps.needle ?? c.timestamps.groin,
        }}
      />
    </Card>
  )
}
