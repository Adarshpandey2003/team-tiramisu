// RN rebuild of team-tiramisu/frontend/src/components/ambulance/RaceForm.tsx: the same five items, hints, legends,
// weak-side switch and meter copy. Answers are big radio tiles (gloves); useRace is the web hook, verbatim.
import { Check } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { InlineError } from '../../shared/components/ambulance/InlineError'
import { LVO_THRESHOLD, type Race, type SaveState, type ScoredKey, type Side } from '../../shared/components/ambulance/useRace'
import { fmtClock } from '../../shared/lib/format'
import { RADIUS, useTheme } from '../../theme/tokens'
import { Button } from '../../ui/Button'
import { Spinner, StatusDot } from '../../ui/Misc'
import { Muted } from '../../ui/Pane'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { Text } from '../../ui/Text'
import { RaceGauge } from '../RaceGauge'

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

/** One RACE item: the question and how to test it, above equal answer tiles; the chosen one is filled and ticked. */
function Item({ n, spec, value, onChange, children }: { n: number; spec: ItemSpec; value: number | null; onChange: (v: number) => void; children?: ReactNode }) {
  const { c } = useTheme()
  const yesNo = spec.legend.length === 2
  return (
    <View style={{ gap: 10, paddingVertical: 16, borderBottomWidth: 1, borderColor: c.border }}>
      <View style={{ gap: 4 }}>
        <Text type="large" weight="semibold">
          {n}. {spec.title}
        </Text>
        <Text color="secondary">{spec.hint}</Text>
        {children}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={spec.title} style={{ flexDirection: 'row', gap: 8 }}>
        {spec.legend.map((label, v) => {
          const on = value === v
          const fg = on ? c.onAccent : c.textPrimary
          return (
            <Pressable
              key={v}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${label}${yesNo ? '' : `, ${points(v)}`}`}
              onPress={() => onChange(v)}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 64,
                paddingHorizontal: 6,
                paddingVertical: 8,
                borderRadius: RADIUS.element,
                borderWidth: 1,
                borderColor: on ? c.accentBg : c.borderStrong,
                backgroundColor: on ? c.accentBg : pressed ? c.muted : c.surface,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 2,
              })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {on && <Check size={16} color={fg} />}
                <Text weight="semibold" align="center" style={{ color: fg, flexShrink: 1 }}>
                  {label}
                </Text>
              </View>
              {!yesNo && (
                <Text type="supporting" hasTabularNumbers style={{ color: fg, opacity: 0.75 }}>
                  {points(v)}
                </Text>
              )}
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

/** The RACE meter, then the five items. The answers go to the backend as they are tapped (see useRace). */
export function RaceForm({ race }: { race: Race; caseId: string }) {
  const { c } = useTheme()
  const { draft, save, score, scored, lvo } = race
  const cortical = corticalItem(draft.items.hemiparesis_side)

  return (
    <View>
      {/* Neutral; the gauge and the title turn red only for a suspected occlusion. */}
      <Muted style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <RaceGauge score={score} size={96} threshold={LVO_THRESHOLD} showLabel={false} />
        <View style={{ flex: 1, gap: 4 }} accessibilityLiveRegion="polite">
          <Text type="large" weight="semibold" style={{ color: lvo ? c.textError : c.textPrimary }}>
            {lvo ? 'Suspected large-vessel occlusion' : score !== null ? 'No large-vessel signs so far' : 'RACE not scored yet'}
          </Text>
          <Text color="secondary">
            {lvo
              ? `RACE ${score} is ${LVO_THRESHOLD} or more: a thrombectomy centre is preferred if it is not too far.`
              : score !== null
                ? 'The nearest stroke unit is usually fastest for thrombolysis.'
                : `Tap an answer for each item. ${LVO_THRESHOLD} or more suggests a large-vessel occlusion.`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text type="supporting" color="secondary">
              {scored} of 5 items scored
            </Text>
            <SaveIndicator state={save} />
          </View>
        </View>
      </Muted>

      {save.kind === 'error' && (
        <View style={{ marginTop: 8 }}>
          <InlineError error={`RACE not saved: ${save.message} Your entries stay on this phone.`} action={<Button size="sm" label="Try again" onPress={() => void race.flush()} />} />
        </View>
      )}

      {[...FIXED_ITEMS, cortical].map((spec, i) => (
        <Item key={spec.key} n={i + 1} spec={spec} value={draft.touched.includes(spec.key) ? draft.items[spec.key] : null} onChange={(v) => race.setItem(spec.key, v)}>
          {spec.key === 'aphasia_or_agnosia' && (
            <View style={{ marginTop: 8, gap: 6 }}>
              <Text weight="medium">Weak side</Text>
              <SegmentedControl
                label="Weak side"
                value={draft.items.hemiparesis_side ?? ''}
                onChange={(v) => race.setSide(v as 'left' | 'right')}
                items={[
                  { value: 'left', label: 'Left' },
                  { value: 'right', label: 'Right' },
                ]}
              />
            </View>
          )}
        </Item>
      ))}
    </View>
  )
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state.kind === 'idle') return null
  if (state.kind === 'dirty' || state.kind === 'saving') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Spinner label="Updating" />
        <Text type="supporting" color="secondary">
          Updating the route
        </Text>
      </View>
    )
  }
  const [variant, text] = state.kind === 'saved' ? (['success', `Saved ${fmtClock(state.at)}`] as const) : (['error', 'Not saved'] as const)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {text}
      </Text>
    </View>
  )
}
