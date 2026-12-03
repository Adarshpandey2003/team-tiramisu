import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { submitRace } from '../../api/client'
import type { Case, RaceItems } from '../../api/types'
import { raceTotal } from '../../api/types'
import { Button } from '../Button'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { RaceGauge } from '../RaceGauge'
import { Segmented } from '../Segmented'
import { cx, fmtClock } from '../../lib/format'
import { upsertCase } from './caseCache'
import { errorText, InlineError } from './InlineError'
import { LkwOverride } from './LkwOverride'

export const LVO_THRESHOLD = 5
const DEBOUNCE_MS = 400

type ScoredKey = Exclude<keyof RaceItems, 'hemiparesis_side'>
type Side = RaceItems['hemiparesis_side']
type Anticoag = 'yes' | 'no' | 'unknown'

interface ItemSpec {
  key: ScoredKey
  title: string
  max: 1 | 2
  legend: string[]
}

const FIXED_ITEMS: ItemSpec[] = [
  { key: 'facial_palsy', title: 'Facial palsy', max: 2, legend: ['Absent', 'Mild', 'Moderate / severe'] },
  { key: 'arm_motor', title: 'Arm motor', max: 2, legend: ['Normal / mild', 'Moderate', 'Severe'] },
  { key: 'leg_motor', title: 'Leg motor', max: 2, legend: ['Normal / mild', 'Moderate', 'Severe'] },
  { key: 'head_gaze_deviation', title: 'Head & gaze deviation', max: 1, legend: ['Absent', 'Present'] },
]

/** Item 5 depends on the hemiparesis side: right-sided weakness -> aphasia, left-sided -> agnosia. */
function corticalItem(side: Side): ItemSpec & { hint: string } {
  if (side === 'right')
    return {
      key: 'aphasia_or_agnosia',
      title: 'Aphasia',
      max: 2,
      legend: ['Performs both tasks', 'Performs one', 'Performs neither'],
      hint: 'Right hemiparesis: ask "Close your eyes" and "Make a fist".',
    }
  if (side === 'left')
    return {
      key: 'aphasia_or_agnosia',
      title: 'Agnosia',
      max: 2,
      legend: ['Recognises arm and deficit', 'Does not recognise one', 'Recognises neither'],
      hint: 'Left hemiparesis: ask "Whose arm is this?" and "Can you move this arm?".',
    }
  return {
    key: 'aphasia_or_agnosia',
    title: 'Aphasia or agnosia',
    max: 2,
    legend: ['Normal', 'Partial', 'Severe'],
    hint: 'Choose the hemiparesis side to test aphasia (right) or agnosia (left).',
  }
}

const ZERO: RaceItems = {
  facial_palsy: 0,
  arm_motor: 0,
  leg_motor: 0,
  head_gaze_deviation: 0,
  aphasia_or_agnosia: 0,
  hemiparesis_side: null,
}
const ALL_KEYS: ScoredKey[] = ['facial_palsy', 'arm_motor', 'leg_motor', 'head_gaze_deviation', 'aphasia_or_agnosia']

const toAnticoag = (v: boolean | null): Anticoag => (v === true ? 'yes' : v === false ? 'no' : 'unknown')
const fromAnticoag = (v: Anticoag): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null)

interface Draft {
  items: RaceItems
  touched: ScoredKey[]
  anticoag: Anticoag
  lkw: string | null
}

type SaveState =
  | { kind: 'idle' }
  | { kind: 'waiting-race' } // only anticoagulants/LKW changed: the endpoint needs RACE items
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: number }
  | { kind: 'error'; message: string }

export interface RaceFormProps {
  c: Case
  /** Local LKW correction (lifted so the case header clock can show it at once). */
  lkwOverride: string | null
  onLkwOverride: (iso: string | null) => void
}

/**
 * RACE entry (5 items, 0–9), anticoagulants and LKW correction. Every change is POSTed (debounced, one request in
 * flight at a time) to /api/cases/{id}/race, which re-runs the deterministic routing decision with phase="scene".
 * Mount with `key={case.id}` so the draft resets per case.
 */
export function RaceForm({ c, lkwOverride, onLkwOverride }: RaceFormProps) {
  const qc = useQueryClient()
  const [draft, setDraft] = useState<Draft>(() => ({
    items: c.race_items ?? ZERO,
    touched: c.race_items ? ALL_KEYS : [],
    anticoag: toAnticoag(c.anticoagulants),
    lkw: lkwOverride,
  }))
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })

  // single-flight submit with a trailing re-send for changes made while a request is running
  const latest = useRef(draft)
  const timer = useRef<number | null>(null)
  const inFlight = useRef(false)
  const again = useRef(false)
  const mounted = useRef(true)
  const caseId = c.id

  const flush = useCallback(async () => {
    const run = async (): Promise<void> => {
      timer.current = null
      if (inFlight.current) {
        again.current = true
        return
      }
      const d = latest.current
      if (d.touched.length === 0) return
      inFlight.current = true
      if (mounted.current) setSave({ kind: 'saving' })
      try {
        const updated = await submitRace(caseId, {
          items: d.items,
          lkw_iso: d.lkw,
          anticoagulants: fromAnticoag(d.anticoag),
        })
        upsertCase(qc, updated)
        if (mounted.current && !again.current) setSave({ kind: 'saved', at: Date.now() })
      } catch (err) {
        if (mounted.current) setSave({ kind: 'error', message: errorText(err) })
      } finally {
        inFlight.current = false
        if (again.current) {
          again.current = false
          void run()
        }
      }
    }
    await run()
  }, [caseId, qc])

  // flush a pending change when the form unmounts (case switch / navigation) so no RACE entry is lost
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        void flush()
      }
    }
  }, [flush])

  const update = (next: Draft) => {
    setDraft(next)
    latest.current = next
    if (timer.current !== null) window.clearTimeout(timer.current)
    if (next.touched.length === 0) {
      timer.current = null
      setSave({ kind: 'waiting-race' })
      return
    }
    setSave({ kind: 'dirty' })
    timer.current = window.setTimeout(() => void flush(), DEBOUNCE_MS)
  }

  const setItem = (key: ScoredKey, value: number) =>
    update({
      ...draft,
      items: { ...draft.items, [key]: value } as RaceItems,
      touched: draft.touched.includes(key) ? draft.touched : [...draft.touched, key],
    })

  const setSide = (side: Side) => update({ ...draft, items: { ...draft.items, hemiparesis_side: side } })

  const setLkw = (iso: string | null) => {
    onLkwOverride(iso)
    update({ ...draft, lkw: iso })
  }

  const scored = draft.touched.length
  const score = scored > 0 ? raceTotal(draft.items) : null
  const lvo = score !== null && score >= LVO_THRESHOLD
  const cortical = corticalItem(draft.items.hemiparesis_side)
  const items: (ItemSpec & { hint?: string })[] = [...FIXED_ITEMS, cortical]
  const anticoagNotResettable = draft.anticoag === 'unknown' && c.anticoagulants !== null

  return (
    <Card
      index={2}
      eyebrow="RACE scale"
      actions={<SaveIndicator state={save} />}
      padding="lg"
    >
      <p className="-mt-1 mb-4 text-xs text-ink-soft">
        Rapid Arterial occlusion Evaluation · score 0–9 · ≥ {LVO_THRESHOLD} suggests a large-vessel occlusion
      </p>
      {save.kind === 'error' && (
        <InlineError
          className="mb-4"
          error={`RACE not saved: ${save.message} Your entries are kept on this tablet.`}
          action={
            <Button size="sm" variant="danger-outline" onClick={() => void flush()}>
              Retry
            </Button>
          }
        />
      )}

      <ol className="space-y-3">
        {items.map((spec, i) => {
          const touched = draft.touched.includes(spec.key)
          const options = Array.from({ length: spec.max + 1 }, (_, v) => ({ value: v, label: String(v) }))
          return (
            <li
              key={spec.key}
              className={cx(
                'rounded-card border p-4 transition-colors',
                touched ? 'border-line bg-canvas' : 'border-dashed border-line-strong bg-surface',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-base font-medium text-ink">
                    <span className="num mr-1 text-ink-muted">{i + 1}.</span>
                    {spec.title}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-soft">
                    {spec.legend.map((l, v) => `${v}: ${l}`).join(' · ')}
                  </div>
                </div>
                <Segmented
                  label={spec.title}
                  size="lg"
                  value={touched ? draft.items[spec.key] : undefined}
                  options={options}
                  onChange={(v) => setItem(spec.key, v)}
                />
              </div>
              {spec.key === 'aphasia_or_agnosia' && (
                <div className="mt-3 border-t border-line pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm text-ink-soft">Hemiparesis side</span>
                    <Segmented<'left' | 'right'>
                      label="Hemiparesis side"
                      size="lg"
                      value={draft.items.hemiparesis_side ?? undefined}
                      options={[
                        { value: 'left', label: 'Left' },
                        { value: 'right', label: 'Right' },
                      ]}
                      onChange={setSide}
                    />
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">{spec.hint}</p>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      {/* score */}
      <div
        className={cx(
          'mt-4 flex flex-wrap items-center gap-5 rounded-card border p-4',
          lvo ? 'border-critical/40 bg-critical-tint' : 'border-line bg-surface',
        )}
      >
        <RaceGauge score={score} size={120} threshold={LVO_THRESHOLD} showLabel={false} />
        <div className="min-w-0 flex-1">
          {lvo ? (
            <>
              <Chip tone="critical" variant="solid" size="md">
                KRITISCH
              </Chip>
              <div className="mt-2 font-mono text-lg font-bold text-ink">LVO-Verdacht · RACE ≥ {LVO_THRESHOLD}</div>
              <div className="text-sm text-ink-soft">High probability of a large-vessel occlusion</div>
            </>
          ) : score !== null ? (
            <>
              <Chip tone="neutral" size="md">
                RACE &lt; {LVO_THRESHOLD}
              </Chip>
              <div className="mt-2 font-mono text-lg font-bold text-ink">No LVO signs so far</div>
              <div className="text-sm text-ink-soft">Nearest stroke unit is usually fastest for lysis</div>
            </>
          ) : (
            <>
              <Chip tone="neutral" size="md">
                Not assessed
              </Chip>
              <div className="mt-2 text-sm text-ink-soft">Tap a score for each item. The routing updates live.</div>
            </>
          )}
          <div className="num mt-2 text-xs text-ink-muted">{scored} / 5 items scored</div>
        </div>
      </div>

      {/* anticoagulants */}
      <div className="mt-4 rounded-card border border-line bg-canvas p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-base font-medium text-ink">Anticoagulants</div>
            <div className="text-xs text-ink-soft">Blood thinners (DOAC, warfarin, heparin) usually rule out lysis</div>
          </div>
          <Segmented<Anticoag>
            label="Anticoagulants"
            size="lg"
            value={draft.anticoag}
            options={[
              { value: 'yes', label: 'Yes', tone: 'warn' },
              { value: 'no', label: 'No' },
              { value: 'unknown', label: 'Unknown', tone: 'neutral' },
            ]}
            onChange={(v) => update({ ...draft, anticoag: v })}
          />
        </div>
        {anticoagNotResettable && (
          <p className="mt-2 text-xs text-warn-strong">
            The case keeps the last known answer ({c.anticoagulants ? 'Yes' : 'No'}). It can be corrected to Yes or No,
            but not reset to unknown.
          </p>
        )}
      </div>

      <div className="mt-4">
        <LkwOverride serverLkw={c.lkw_iso} override={draft.lkw} pending={scored === 0} onChange={setLkw} />
      </div>
    </Card>
  )
}

function SaveIndicator({ state }: { state: SaveState }) {
  switch (state.kind) {
    case 'idle':
      return null
    case 'waiting-race':
      return <Chip tone="neutral">Score one RACE item to send</Chip>
    case 'dirty':
    case 'saving':
      return (
        <Chip tone="primary" dot>
          Re-deciding…
        </Chip>
      )
    case 'saved':
      return (
        <Chip tone="secure" dot>
          Saved {fmtClock(state.at)}
        </Chip>
      )
    case 'error':
      return (
        <Chip tone="critical" title={state.message}>
          Not saved
        </Chip>
      )
  }
}
