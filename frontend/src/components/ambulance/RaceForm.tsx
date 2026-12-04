import { Button } from '@astryxdesign/core/Button'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Spinner } from '@astryxdesign/core/Spinner'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { patchCase, submitRace } from '../../api/client'
import type { Case, RaceItems, UpdateCaseRequest } from '../../api/types'
import { raceTotal } from '../../api/types'
import { RaceGauge } from '../RaceGauge'
import { Group } from '../ui/Pane'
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
  { key: 'facial_palsy', title: 'Facial palsy', max: 2, legend: ['none', 'mild', 'moderate or severe'] },
  { key: 'arm_motor', title: 'Arm weakness', max: 2, legend: ['normal or mild', 'moderate', 'severe'] },
  { key: 'leg_motor', title: 'Leg weakness', max: 2, legend: ['normal or mild', 'moderate', 'severe'] },
  { key: 'head_gaze_deviation', title: 'Head and eyes turned to one side', max: 1, legend: ['no', 'yes'] },
]

/** Item 5 depends on the hemiparesis side: right-sided weakness -> aphasia, left-sided -> agnosia. */
function corticalItem(side: Side): ItemSpec & { hint: string } {
  if (side === 'right')
    return {
      key: 'aphasia_or_agnosia',
      title: 'Aphasia',
      max: 2,
      legend: ['does both tasks', 'does one', 'does neither'],
      hint: 'Weakness on the right: ask “Close your eyes” and “Make a fist”.',
    }
  if (side === 'left')
    return {
      key: 'aphasia_or_agnosia',
      title: 'Agnosia',
      max: 2,
      legend: ['recognises arm and weakness', 'misses one', 'recognises neither'],
      hint: 'Weakness on the left: ask “Whose arm is this?” and “Can you move this arm?”.',
    }
  return {
    key: 'aphasia_or_agnosia',
    title: 'Aphasia or agnosia',
    max: 2,
    legend: ['normal', 'partial', 'severe'],
    hint: 'Choose the weak side first: right tests language (aphasia), left tests awareness (agnosia).',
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

/** What still has to reach the server: RACE items (POST /race) and/or fact corrections (PATCH). */
interface Pending {
  race: boolean
  patch: UpdateCaseRequest
}
const NOTHING: Pending = { race: false, patch: {} }
const hasWork = (p: Pending) => p.race || Object.keys(p.patch).length > 0

type SaveState =
  | { kind: 'idle' }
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
 * RACE entry (5 items, 0–9), anticoagulants and LKW correction. Changes are sent debounced, one request in flight
 * at a time: RACE items to POST /api/cases/{id}/race, anticoagulants (incl. reset to unknown) and LKW to
 * PATCH /api/cases/{id}. Both re-run the deterministic routing decision. Mount with `key={case.id}` so the draft
 * resets per case.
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
  // LKW before any correction on this tablet: "Undo correction" restores it on the server
  const [originalLkw] = useState(c.lkw_iso)

  // single-flight submit with a trailing re-send for changes made while a request is running
  const latest = useRef(draft)
  const pending = useRef<Pending>(NOTHING)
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
      const job = pending.current
      if (!hasWork(job)) return
      pending.current = NOTHING
      inFlight.current = true
      if (mounted.current) setSave({ kind: 'saving' })
      try {
        if (Object.keys(job.patch).length > 0) upsertCase(qc, await patchCase(caseId, job.patch))
        if (job.race) upsertCase(qc, await submitRace(caseId, { items: latest.current.items }))
        if (mounted.current && !again.current) setSave({ kind: 'saved', at: Date.now() })
      } catch (err) {
        // keep the unsent part (newer edits win) so Retry or the next change sends it again
        const newer = pending.current
        pending.current = { race: job.race || newer.race, patch: { ...job.patch, ...newer.patch } }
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

  const update = (next: Draft, change: Partial<Pending>) => {
    setDraft(next)
    latest.current = next
    const p = pending.current
    pending.current = { race: p.race || !!change.race, patch: { ...p.patch, ...change.patch } }
    if (!hasWork(pending.current)) return
    if (timer.current !== null) window.clearTimeout(timer.current)
    setSave({ kind: 'dirty' })
    timer.current = window.setTimeout(() => void flush(), DEBOUNCE_MS)
  }

  const setItem = (key: ScoredKey, value: number) =>
    update(
      {
        ...draft,
        items: { ...draft.items, [key]: value } as RaceItems,
        touched: draft.touched.includes(key) ? draft.touched : [...draft.touched, key],
      },
      { race: true },
    )

  // the side only changes the item-5 wording: it rides along once at least one item is scored
  const setSide = (side: Side) =>
    update({ ...draft, items: { ...draft.items, hemiparesis_side: side } }, { race: draft.touched.length > 0 })

  const setAnticoag = (v: Anticoag) => update({ ...draft, anticoag: v }, { patch: { anticoagulants: fromAnticoag(v) } })

  const setLkw = (iso: string | null) => {
    onLkwOverride(iso)
    update({ ...draft, lkw: iso }, { patch: { lkw_iso: iso ?? originalLkw } })
  }

  const scored = draft.touched.length
  const score = scored > 0 ? raceTotal(draft.items) : null
  const lvo = score !== null && score >= LVO_THRESHOLD
  const cortical = corticalItem(draft.items.hemiparesis_side)
  const items: (ItemSpec & { hint?: string })[] = [...FIXED_ITEMS, cortical]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Text as="p" color="secondary">
          Rapid Arterial oCclusion Evaluation, 0 to 9. A score of {LVO_THRESHOLD} or more suggests a large-vessel occlusion. The
          route updates as you tap.
        </Text>
        <SaveIndicator state={save} />
      </div>

      {save.kind === 'error' && (
        <InlineError
          error={`RACE not saved: ${save.message} Your entries stay on this tablet.`}
          action={<Button size="sm" label="Try again" onClick={() => void flush()} />}
        />
      )}

      <ol className="flex flex-col">
        {items.map((spec, i) => {
          const touched = draft.touched.includes(spec.key)
          return (
            <li key={spec.key} className="flex flex-col gap-3 border-b border-border py-4 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Text weight="semibold">
                    {i + 1}. {spec.title}
                  </Text>
                  <Text type="supporting" color="secondary">
                    {spec.legend.map((l, v) => `${v} ${l}`).join(', ')}
                  </Text>
                </div>
                <div className={cx(spec.max === 2 ? 'w-60' : 'w-40', 'max-w-full shrink-0')}>
                  <SegmentedControl
                    label={spec.title}
                    size="lg"
                    layout="fill"
                    value={touched ? String(draft.items[spec.key]) : ''}
                    onChange={(v) => setItem(spec.key, Number(v))}
                  >
                    {Array.from({ length: spec.max + 1 }, (_, v) => (
                      <SegmentedControlItem key={v} value={String(v)} label={String(v)} />
                    ))}
                  </SegmentedControl>
                </div>
              </div>
              {spec.key === 'aphasia_or_agnosia' && (
                <div className="flex flex-col gap-2 rounded-md bg-muted p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Text>Which side is weak?</Text>
                    <div className="w-60 max-w-full">
                      <SegmentedControl
                        label="Weak side"
                        size="lg"
                        layout="fill"
                        value={draft.items.hemiparesis_side ?? ''}
                        onChange={(v) => setSide(v as 'left' | 'right')}
                      >
                        <SegmentedControlItem value="left" label="Left" />
                        <SegmentedControlItem value="right" label="Right" />
                      </SegmentedControl>
                    </div>
                  </div>
                  <Text type="supporting" color="secondary">
                    {spec.hint}
                  </Text>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      <div className={cx('flex flex-wrap items-center gap-5 rounded-lg p-4', lvo ? 'bg-error-muted' : 'bg-muted')} aria-live="polite">
        <RaceGauge score={score} size={112} threshold={LVO_THRESHOLD} showLabel={false} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {lvo ? (
            <>
              <Text type="large" weight="semibold" color="inherit" className="text-on-error-muted">
                Suspected large-vessel occlusion
              </Text>
              <Text color="inherit" className="text-on-error-muted">
                RACE {score} is {LVO_THRESHOLD} or more. A thrombectomy centre is preferred if it is not too far.
              </Text>
            </>
          ) : score !== null ? (
            <>
              <Text type="large" weight="semibold">
                No large-vessel signs so far
              </Text>
              <Text color="secondary">The nearest stroke unit is usually fastest for thrombolysis.</Text>
            </>
          ) : (
            <>
              <Text type="large" weight="semibold">
                Not scored yet
              </Text>
              <Text color="secondary">Tap a score for each item.</Text>
            </>
          )}
          <Text type="supporting" color={lvo ? 'inherit' : 'secondary'} className={lvo ? 'text-on-error-muted' : undefined}>
            {scored} of 5 items scored
          </Text>
        </div>
      </div>

      <Group label="Blood thinners">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Text color="secondary">DOAC, warfarin or heparin usually rule out thrombolysis.</Text>
          <div className="w-72 max-w-full">
            <SegmentedControl label="Blood thinners" size="lg" layout="fill" value={draft.anticoag} onChange={(v) => setAnticoag(v as Anticoag)}>
              <SegmentedControlItem value="yes" label="Yes" />
              <SegmentedControlItem value="no" label="No" />
              <SegmentedControlItem value="unknown" label="Unknown" />
            </SegmentedControl>
          </div>
        </div>
      </Group>

      <LkwOverride serverLkw={c.lkw_iso} override={draft.lkw} pending={false} onChange={setLkw} />
    </div>
  )
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state.kind === 'idle') return null
  if (state.kind === 'dirty' || state.kind === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Spinner size="sm" aria-label="Updating" />
        <Text type="supporting" color="secondary">
          Updating the route
        </Text>
      </span>
    )
  }
  const [variant, text] =
    state.kind === 'saved'
      ? (['success', `Saved ${fmtClock(state.at)}`] as const)
      : state.kind === 'error'
        ? (['error', 'Not saved'] as const)
        : (['neutral', 'Not sent yet'] as const)
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {text}
      </Text>
    </span>
  )
}
