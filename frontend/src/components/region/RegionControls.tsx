import { Chip } from '../Chip'
import { Segmented } from '../Segmented'
import { Toggle } from '../Toggle'
import { cx, fmtMinutes } from '../../lib/format'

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

const RACE_OPTIONS = Array.from({ length: 10 }, (_, v) => ({
  value: v,
  label: String(v),
  tone: v >= LVO_THRESHOLD ? ('critical' as const) : ('primary' as const),
}))

export interface RegionControlsProps {
  value: RegionParams
  onChange: (next: RegionParams) => void
}

/** RACE 0–9, time since last known well (slider or unknown), anticoagulated switch. */
export function RegionControls({ value, onChange }: RegionControlsProps) {
  const { race, lkw, anticoagulants } = value
  const lvo = race >= LVO_THRESHOLD
  const sliderValue = lkw ?? 60
  const windowState =
    lkw === null ? null : lkw >= LYSIS_WINDOW_MIN ? 'closed' : lkw >= LYSIS_WINDOW_MIN - 90 ? 'closing' : 'open'

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-ink" id="race-label">
            RACE score
          </span>
          {lvo ? (
            <Chip tone="critical" dot>
              LVO suspected
            </Chip>
          ) : (
            <Chip tone="neutral">No LVO (RACE &lt; {LVO_THRESHOLD})</Chip>
          )}
        </div>
        <Segmented
          label="RACE score"
          block
          size="md"
          className="[&>button]:min-w-0 [&>button]:px-0"
          options={RACE_OPTIONS}
          value={race}
          onChange={(v) => onChange({ ...value, race: v })}
        />
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <label htmlFor="lkw-slider" className="text-sm font-semibold text-ink">
            Time since last known well
          </label>
          <span
            className={cx(
              'num rounded-md px-2 py-0.5 text-sm font-semibold',
              lkw === null
                ? 'bg-surface text-ink-soft'
                : windowState === 'closed'
                  ? 'bg-critical-tint text-critical'
                  : windowState === 'closing'
                    ? 'bg-warn-tint text-warn-strong'
                    : 'bg-primary-tint text-primary',
            )}
          >
            {lkw === null ? 'unknown' : fmtMinutes(lkw)}
          </span>
        </div>
        <input
          id="lkw-slider"
          type="range"
          min={0}
          max={LKW_MAX_MIN}
          step={LKW_STEP_MIN}
          value={sliderValue}
          onChange={(e) => onChange({ ...value, lkw: Number(e.target.value) })}
          className={cx('w-full accent-primary', lkw === null && 'opacity-40')}
          aria-valuetext={lkw === null ? 'unknown' : `${lkw} minutes`}
        />
        <div className="relative mt-1 flex justify-between font-mono text-[11px] text-ink-muted">
          <span>0</span>
          <span
            className="absolute -translate-x-1/2 text-warn-strong"
            style={{ left: `${(LYSIS_WINDOW_MIN / LKW_MAX_MIN) * 100}%` }}
          >
            4.5 h
          </span>
          <span>6 h</span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs text-ink-soft">
            {lkw === null
              ? 'Unknown onset: time windows not applied.'
              : windowState === 'closed'
                ? 'Lysis window (4.5 h) closed: thrombectomy only.'
                : windowState === 'closing'
                  ? 'Lysis window closing: drive time decides.'
                  : 'Within the 4.5 h lysis window.'}
          </span>
          <button
            type="button"
            onClick={() => onChange({ ...value, lkw: lkw === null ? 60 : null })}
            className="shrink-0 font-mono text-[11px] font-semibold text-primary underline-offset-2 hover:underline"
          >
            {lkw === null ? 'set time' : 'mark unknown'}
          </button>
        </div>
      </div>

      <Toggle
        label="Anticoagulated"
        hint="Contraindication check for IV thrombolysis"
        checked={anticoagulants}
        onChange={(c) => onChange({ ...value, anticoagulants: c })}
      />
    </div>
  )
}
