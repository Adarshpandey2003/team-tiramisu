// RN rebuild of team-tiramisu/frontend/src/components/RoutingOptionsControl.tsx. The pure helpers are the web's,
// unchanged (the web file mixes them with DOM controls, so it cannot be synced as a whole).
import { View } from 'react-native'
import type { DecideRequest, DecisionMode, RoutingOptions, TimeProfile } from '../shared/api/types'
import { Switch } from '../ui/Form'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Text } from '../ui/Text'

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
  /** Smaller controls, no description. */
  compact?: boolean
}

/** Helicopter switch + time profile (realistic / target) + decision mode (rule / expected). */
export function RoutingOptionsControl({ value, onChange, isDisabled, compact }: RoutingOptionsControlProps) {
  const size = compact ? 'sm' : 'lg'
  return (
    <View style={{ gap: 12 }}>
      <Switch
        label="🚁 Helicopter available"
        description={compact ? undefined : 'Daylight, no fog or snow, helicopter free. Flies only if 10+ min faster than the road.'}
        value={value.helicopter}
        isDisabled={isDisabled}
        onChange={(on) => onChange({ ...value, helicopter: on })}
      />
      <View style={{ gap: 6 }}>
        <Text type="supporting" color="secondary">
          Times
        </Text>
        <SegmentedControl
          label="Time profile"
          size={size}
          value={value.profile}
          isDisabled={isDisabled}
          onChange={(v) => onChange({ ...value, profile: v as TimeProfile })}
          items={[
            { value: 'realistic', label: 'Realistic' },
            { value: 'target', label: 'Target' },
          ]}
        />
      </View>
      <View style={{ gap: 6 }}>
        <Text type="supporting" color="secondary">
          Decision
        </Text>
        <SegmentedControl
          label="Decision mode"
          size={size}
          value={value.mode}
          isDisabled={isDisabled}
          onChange={(v) => onChange({ ...value, mode: v as DecisionMode })}
          items={[
            { value: 'rule', label: 'Rule' },
            { value: 'expected', label: 'Expected time' },
          ]}
        />
      </View>
    </View>
  )
}
