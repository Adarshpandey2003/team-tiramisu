// Routing inputs the engine takes besides the patient: helicopter, time profile, decision mode.
// Used where routing is requested (Region controls, the dispatch call, the ambulance case). Sent as DecideRequest
// fields (`helicopter_available`, `profile`, `decision_mode`) or as case routing options (`time_profile`, ...).

import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import type { ReactNode } from 'react'
import type { DecideRequest, DecisionMode, RoutingOptions, TimeProfile } from '../api/types'
import { cx } from '../lib/format'

export interface RoutingChoice {
  helicopter: boolean
  profile: TimeProfile
  mode: DecisionMode
}

/** Server defaults (no helicopter, TIME_PROFILE=realistic, DECISION_MODE=rule). */
export const DEFAULT_ROUTING: RoutingChoice = { helicopter: false, profile: 'realistic', mode: 'rule' }

/** Fields for POST /api/routing/decide. */
export const toDecideFields = (c: RoutingChoice): Pick<DecideRequest, 'helicopter_available' | 'profile' | 'decision_mode'> => ({
  helicopter_available: c.helicopter,
  profile: c.profile,
  decision_mode: c.mode,
})

/** Case routing options for create / race / PATCH. */
export const toCaseOptions = (c: RoutingChoice): RoutingOptions => ({
  helicopter_available: c.helicopter,
  time_profile: c.profile,
  decision_mode: c.mode,
})

/** The stored options of a case, null fields = server default. */
export const fromCaseOptions = (o: RoutingOptions | null | undefined): RoutingChoice => ({
  helicopter: o?.helicopter_available ?? DEFAULT_ROUTING.helicopter,
  profile: o?.time_profile ?? DEFAULT_ROUTING.profile,
  mode: o?.decision_mode ?? DEFAULT_ROUTING.mode,
})

export interface RoutingOptionsControlProps {
  value: RoutingChoice
  onChange: (next: RoutingChoice) => void
  isDisabled?: boolean
  /** One row of small controls instead of the stacked form. */
  compact?: boolean
  className?: string
}

function Labeled({ label, compact, children }: { label: string; compact?: boolean; children: ReactNode }) {
  return (
    <span className={cx('inline-flex', compact ? 'items-center gap-2' : 'flex-col items-start gap-1.5')}>
      <Text type="supporting" color="secondary">
        {label}
      </Text>
      {children}
    </span>
  )
}

/** Helicopter switch + time profile (realistic / target) + decision mode (rule / expected). */
export function RoutingOptionsControl({ value, onChange, isDisabled, compact, className }: RoutingOptionsControlProps) {
  return (
    <div className={cx(compact ? 'flex flex-wrap items-center gap-x-4 gap-y-2' : 'flex flex-col gap-4', className)}>
      <Switch
        size={compact ? 'sm' : undefined}
        label="Helicopter available"
        description={compact ? undefined : 'Daylight, no fog or snow, helicopter free. Flies only if 10+ min faster than the road.'}
        value={value.helicopter}
        isDisabled={isDisabled}
        onChange={(on) => onChange({ ...value, helicopter: on })}
      />
      <Labeled label="Times" compact={compact}>
      <SegmentedControl
        label="Time profile"
        size={compact ? 'sm' : undefined}
        value={value.profile}
        isDisabled={isDisabled}
        onChange={(v) => onChange({ ...value, profile: v as TimeProfile })}
      >
        <SegmentedControlItem value="realistic" label="Realistic" />
        <SegmentedControlItem value="target" label="Target" />
      </SegmentedControl>
      </Labeled>
      <Labeled label="Decision" compact={compact}>
      <SegmentedControl
        label="Decision mode"
        size={compact ? 'sm' : undefined}
        value={value.mode}
        isDisabled={isDisabled}
        onChange={(v) => onChange({ ...value, mode: v as DecisionMode })}
      >
        <SegmentedControlItem value="rule" label="Rule" />
        <SegmentedControlItem value="expected" label="Expected time" />
      </SegmentedControl>
      </Labeled>
    </div>
  )
}
