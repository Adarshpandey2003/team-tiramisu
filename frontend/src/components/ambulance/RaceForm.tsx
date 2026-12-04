import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Spinner } from '@astryxdesign/core/Spinner'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { Check } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { cx, fmtClock } from '../../lib/format'
import { RaceGauge } from '../RaceGauge'
import { InlineError } from './InlineError'
import { LVO_THRESHOLD, type Race, type SaveState, type ScoredKey, type Side } from './useRace'

interface ItemSpec {
  key: ScoredKey
  title: string
  /** How to test it, with the RACE grades in plain words. */
  hint: string
  /** One answer per score, from 0 up. */
  legend: string[]
}

const FIXED_ITEMS: ItemSpec[] = [
  {
    key: 'facial_palsy',
    title: 'Facial palsy',
    hint: 'Ask them to show their teeth. Mild: slightly uneven. Moderate or severe: clearly uneven.',
    legend: ['None', 'Mild', 'Moderate or severe'],
  },
  {
    key: 'arm_motor',
    title: 'Arm weakness',
    hint: 'Hold the arm out, 90° sitting or 45° lying. Moderate: falls before 10 s. Severe: cannot lift it.',
    legend: ['Normal or mild', 'Moderate', 'Severe'],
  },
  {
    key: 'leg_motor',
    title: 'Leg weakness',
    hint: 'Lying down, raise the leg to 30°. Moderate: falls before 5 s. Severe: cannot lift it.',
    legend: ['Normal or mild', 'Moderate', 'Severe'],
  },
  {
    key: 'head_gaze_deviation',
    title: 'Head and eyes turned to one side',
    hint: 'Yes if the head and eyes stay turned and cannot follow to both sides.',
    legend: ['No', 'Yes'],
  },
]

/** Item 5 depends on the weak side: right-sided weakness -> aphasia, left-sided -> agnosia. */
function corticalItem(side: Side): ItemSpec {
  if (side === 'right')
    return { key: 'aphasia_or_agnosia', title: 'Aphasia', hint: 'Ask “Close your eyes” and “Make a fist”.', legend: ['Does both tasks', 'Does one', 'Does neither'] }
  if (side === 'left')
    return {
      key: 'aphasia_or_agnosia',
      title: 'Agnosia',
      hint: 'Show them the weak arm. Ask “Whose arm is this?” and “Can you move it?”.',
      legend: ['Recognises arm and weakness', 'Misses one', 'Recognises neither'],
    }
  return {
    key: 'aphasia_or_agnosia',
    title: 'Aphasia or agnosia',
    hint: 'Choose the weak side first: right tests language (aphasia), left tests awareness (agnosia).',
    legend: ['Normal', 'Partial', 'Severe'],
  }
}

const points = (v: number) => (v === 1 ? '1 point' : `${v} points`)

/**
 * One RACE item: the question and how to test it, beside equal answer buttons (stacked when the column is narrow).
 * Native radios, so arrow keys and screen readers work; the chosen answer is filled and ticked.
 */
function Item({ n, spec, name, value, onChange, children }: { n: number; spec: ItemSpec; name: string; value: number | null; onChange: (v: number) => void; children?: ReactNode }) {
  const id = useId()
  // A yes/no item says only No and Yes.
  const yesNo = spec.legend.length === 2
  return (
    <li className="flex flex-col gap-3 border-b border-border py-5 last:border-b-0 @2xl:flex-row @2xl:items-center @2xl:gap-6">
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <Text id={id} type="large" weight="semibold">
          {n}. {spec.title}
        </Text>
        <Text id={`${id}-hint`} color="secondary">
          {spec.hint}
        </Text>
        {children}
      </span>
      <div role="radiogroup" aria-labelledby={id} aria-describedby={`${id}-hint`} className="grid w-full shrink-0 grid-cols-3 gap-2 @2xl:w-3/5">
        {spec.legend.map((label, v) => {
          const on = value === v
          return (
            <label
              key={v}
              className={cx(
                'flex min-h-16 cursor-pointer flex-col items-center justify-center rounded-lg border px-3 py-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
                on ? 'border-accent-bg bg-accent-bg text-on-accent' : 'border-border-strong bg-surface text-primary hover:bg-muted',
              )}
            >
              <input type="radio" name={name} value={v} checked={on} onChange={() => onChange(v)} className="sr-only" />
              <span className="flex items-center justify-center gap-1.5">
                {on && <Icon icon={Check} size="sm" color="inherit" />}
                <Text weight="semibold" color="inherit">
                  {label}
                </Text>
              </span>
              {!yesNo && (
                <Text type="supporting" color="inherit" hasTabularNumbers className="opacity-75">
                  {points(v)}
                </Text>
              )}
            </label>
          )
        })}
      </div>
    </li>
  )
}

/** The RACE meter, then the five items. The answers go to the backend as they are tapped (see useRace). */
export function RaceForm({ race, caseId }: { race: Race; caseId: string }) {
  const { draft, save, score, scored, lvo } = race
  const cortical = corticalItem(draft.items.hemiparesis_side)

  return (
    <div className="flex flex-col">
      <div className="z-10 -mx-5 bg-surface px-5 pb-2 lg:sticky lg:top-0">
        {/* Neutral; the gauge and the title turn red only for a suspected occlusion. */}
        <div className="flex items-center gap-4 rounded-lg bg-muted p-4" aria-live="polite">
          <RaceGauge score={score} size={96} threshold={LVO_THRESHOLD} showLabel={false} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Text type="large" weight="semibold" color="inherit" className={lvo ? 'text-error' : 'text-primary'}>
              {lvo ? 'Suspected large-vessel occlusion' : score !== null ? 'No large-vessel signs so far' : 'RACE not scored yet'}
            </Text>
            <Text color="secondary">
              {lvo
                ? `RACE ${score} is ${LVO_THRESHOLD} or more: a thrombectomy centre is preferred if it is not too far.`
                : score !== null
                  ? 'The nearest stroke unit is usually fastest for thrombolysis.'
                  : `Tap an answer for each item. ${LVO_THRESHOLD} or more suggests a large-vessel occlusion.`}
            </Text>
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <Text type="supporting" color="secondary">
                {scored} of 5 items scored
              </Text>
              <SaveIndicator state={save} />
            </span>
          </div>
        </div>
      </div>

      {save.kind === 'error' && (
        <InlineError
          error={`RACE not saved: ${save.message} Your entries stay on this tablet.`}
          action={<Button size="sm" label="Try again" onClick={() => void race.flush()} />}
        />
      )}

      <ol className="@container flex flex-col">
        {[...FIXED_ITEMS, cortical].map((spec, i) => (
          <Item
            key={spec.key}
            n={i + 1}
            spec={spec}
            name={`${caseId}-${spec.key}`}
            value={draft.touched.includes(spec.key) ? draft.items[spec.key] : null}
            onChange={(v) => race.setItem(spec.key, v)}
          >
            {spec.key === 'aphasia_or_agnosia' && (
              <span className="mt-2 flex flex-wrap items-center gap-3">
                <Text weight="medium">Weak side</Text>
                <span className="w-48 max-w-full">
                  <SegmentedControl label="Weak side" size="lg" layout="fill" value={draft.items.hemiparesis_side ?? ''} onChange={(v) => race.setSide(v as 'left' | 'right')}>
                    <SegmentedControlItem value="left" label="Left" />
                    <SegmentedControlItem value="right" label="Right" />
                  </SegmentedControl>
                </span>
              </span>
            )}
          </Item>
        ))}
      </ol>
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
        : (['neutral', 'Score one item to send'] as const)
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {text}
      </Text>
    </span>
  )
}
