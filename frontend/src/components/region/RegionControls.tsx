import { Badge } from '@astryxdesign/core/Badge'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Slider } from '@astryxdesign/core/Slider'
import { Switch } from '@astryxdesign/core/Switch'
import { fmtMinutes } from '../../lib/format'
import { Group } from '../ui/Pane'

/** RACE at or above this suggests a large-vessel occlusion (same threshold as the engine and RaceGauge). */
export const LVO_THRESHOLD = 5
export const LKW_MAX_MIN = 360
const LKW_STEP_MIN = 5
/** IV thrombolysis window (4.5 h). */
const LYSIS_WINDOW_MIN = 270

export interface RegionParams {
  race: number
  /** Minutes since last known well; null = unknown. */
  lkw: number | null
  anticoagulants: boolean
}

const RACE_VALUES = Array.from({ length: 10 }, (_, v) => String(v))

export interface RegionControlsProps {
  value: RegionParams
  onChange: (next: RegionParams) => void
}

/** The imagined patient: RACE 0–9, time since last known well (or unknown), blood thinners. */
export function RegionControls({ value, onChange }: RegionControlsProps) {
  const { race, lkw, anticoagulants } = value
  const status =
    lkw === null
      ? undefined
      : lkw >= LYSIS_WINDOW_MIN
        ? { type: 'warning' as const, message: 'Past 4.5 h: no lysis, only thrombectomy counts' }
        : lkw >= LYSIS_WINDOW_MIN - 90
          ? { type: 'warning' as const, message: 'The lysis window is closing: drive time decides' }
          : undefined

  return (
    <div className="flex flex-col gap-6">
      <Group
        label="RACE score"
        aside={
          race >= LVO_THRESHOLD ? (
            <Badge variant="error" label="Suspected large-vessel occlusion" />
          ) : (
            <Badge label="Below 5: no large-vessel signs" />
          )
        }
      >
        <div className="tib-dense-segments">
          <SegmentedControl label="RACE score" layout="fill" value={String(race)} onChange={(v) => onChange({ ...value, race: Number(v) })}>
            {RACE_VALUES.map((v) => (
              <SegmentedControlItem key={v} value={v} label={v} />
            ))}
          </SegmentedControl>
        </div>
      </Group>

      <div className="flex flex-col gap-3">
        <Slider
          label="Time since last known well"
          width="100%"
          min={0}
          max={LKW_MAX_MIN}
          step={LKW_STEP_MIN}
          value={lkw ?? 60}
          valueDisplay="text"
          formatValue={(v) => fmtMinutes(v)}
          marks={[
            { value: 0, label: '0' },
            { value: LYSIS_WINDOW_MIN, label: '4.5 h' },
            { value: LKW_MAX_MIN, label: '6 h' },
          ]}
          status={status}
          isDisabled={lkw === null}
          disabledMessage="The onset time is unknown, so the time windows are not applied"
          onChange={(v: number) => onChange({ ...value, lkw: v })}
        />
        <Switch size="sm" label="Onset time unknown" value={lkw === null} onChange={(on) => onChange({ ...value, lkw: on ? null : 60 })} />
      </div>

      <Switch
        label="Takes blood thinners"
        description="Rules out the clot-dissolving drug (lysis)"
        value={anticoagulants}
        onChange={(on) => onChange({ ...value, anticoagulants: on })}
      />
    </div>
  )
}
