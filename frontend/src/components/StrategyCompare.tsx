import { Badge } from '@astryxdesign/core/Badge'
import { Text } from '@astryxdesign/core/Text'
import type { Decision, Hospital, StrategyResult, TransportMode } from '../api/types'
import { useHospitalMap } from '../hooks/useHospitals'
import { cx, fmtMinutes, fmtStrategy, STRATEGY_PLAIN } from '../lib/format'

export interface StrategyCompareProps {
  decision: Decision | null | undefined
  /** Hospital lookup; defaults to `useHospitalMap()`. */
  hospitals?: Record<string, Hospital>
  /** Compact: drive, thrombolysis and thrombectomy rows only, no "why" list (the call desk's preliminary view). */
  compact?: boolean
  /** Hide the big "minutes sooner" figure. */
  hideSaved?: boolean
  /** Dim stale data while a newer decision loads. */
  loading?: boolean
  /** Shown when there is no decision yet. */
  emptyText?: string
  className?: string
}

type Row = {
  label: string
  get: (s: StrategyResult) => number | null | undefined
  compare?: boolean
  full?: boolean
  /** Only shown when the decision asks for it. */
  when?: (d: Decision) => boolean
}

const ROWS: Row[] = [
  { label: 'To first hospital', get: (s) => s.drive_to_first_min },
  // Only filled when a helicopter leg replaced the road: the road time for comparison.
  { label: 'By road instead', get: (s) => (s.transport_mode === 'air' ? s.ground_drive_to_first_min : null) },
  { label: 'Transfer', get: (s) => s.transfer_drive_min },
  { label: 'Thrombolysis starts in', get: (s) => s.needle_min, compare: true },
  { label: 'Thrombectomy starts in', get: (s) => s.groin_min, compare: true },
  { label: 'Onset to thrombolysis', get: (s) => s.onset_to_needle_min, compare: true, full: true },
  { label: 'Onset to thrombectomy', get: (s) => s.onset_to_groin_min, compare: true, full: true },
  {
    label: 'Expected time to treatment',
    get: (s) => s.expected_treatment_min,
    compare: true,
    when: (d) => d.decision_mode === 'expected',
  },
]

/** Transport mode of a leg, with the icon the crews know. Missing = road (older backends). */
export const modeLabel = (m: TransportMode | null | undefined) => (m === 'air' ? '🚁 Helicopter' : '🚑 Road')

/** Plain-English text for Decision.flags; unknown flags are shown as they come. */
export const FLAG_TEXT: Record<string, string> = {
  onset_unknown_using_last_known_well: 'Onset unknown: windows counted from last known well',
  lysis_window_closed: 'Thrombolysis window closed',
  late_window_requires_advanced_imaging: 'Late window: advanced imaging required',
  thrombectomy_window_closed: 'Thrombectomy window closed',
  anticoagulated_no_lysis: 'On anticoagulants: no thrombolysis',
}
const flagText = (f: string) => FLAG_TEXT[f] ?? f.replace(/_/g, ' ')

/** "LVO probability 51 %" (null without RACE). */
export const fmtPLvo = (p: number | null | undefined) => (p == null ? null : `LVO probability ${Math.round(p * 100)} %`)

/** The line style each strategy has on the maps. */
export function StrategySwatch({ strategy }: { strategy: string }) {
  return strategy === 'mothership' ? (
    <span aria-hidden className="inline-block w-5 shrink-0 border-t-[3px] border-blue-vivid" />
  ) : (
    <span aria-hidden className="inline-block w-5 shrink-0 border-t-2 border-dashed border-gray-vivid" />
  )
}

const name = (hmap: Record<string, Hospital>, id: string) => hmap[id]?.name ?? id

/**
 * Drip-and-ship versus mothership for one decision: where to go and why, in plain words, with the
 * deterministic engine's explanation. The recommended column is shaded and marked.
 */
export function StrategyCompare({ decision, hospitals, compact, hideSaved, loading, emptyText, className }: StrategyCompareProps) {
  const fallbackMap = useHospitalMap()
  const hmap = hospitals ?? fallbackMap

  if (!decision) {
    return (
      <Text as="p" color="secondary" className={className}>
        {emptyText ?? 'No routing decision yet.'}
      </Text>
    )
  }

  const order = { drip_and_ship: 0, mothership: 1 } as const
  const strategies = [...decision.strategies].sort((a, b) => order[a.key] - order[b.key])
  const rows = ROWS.filter((r) => !(compact && r.full))
    .filter((r) => !r.when || r.when(decision))
    .filter((r) => strategies.some((s) => r.get(s) != null))
  const flags = decision.flags ?? []
  const lateWindow =
    !flags.includes('late_window_requires_advanced_imaging') &&
    strategies.some((s) => s.key === decision.recommended && s.thrombectomy_window === 'late')
  const byAir = decision.recommended_transport_mode === 'air'
  const pLvo = fmtPLvo(decision.p_lvo)
  const target = name(hmap, decision.recommended_hospital_id)
  const savedGroin = Math.round(decision.minutes_saved_groin)
  const savedNeedle = Math.round(decision.minutes_saved_needle)

  const headline = compact
    ? `Likely destination: ${target}`
    : decision.recommended === 'mothership'
      ? `Go directly to ${target}${byAir ? ' by helicopter' : ''}`
      : `Go to the nearest stroke unit, ${target}${byAir ? ' by helicopter' : ''}`

  const needleLine =
    decision.lysis_possible && savedNeedle !== 0
      ? ` Thrombolysis ${Math.abs(savedNeedle)} min ${savedNeedle > 0 ? 'sooner' : 'later'}.`
      : ''

  return (
    <div className={cx('flex flex-col gap-4 transition-opacity', loading && 'opacity-60', className)} aria-busy={loading}>
      <div className="flex flex-col gap-2">
        <Text as="p" type="large" weight="semibold" textWrap="balance">
          {headline}
        </Text>
        {!hideSaved && !compact && savedGroin > 0 ? (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Text type="display-3" hasTabularNumbers>
              {savedGroin} min
            </Text>
            <Text color="secondary">sooner to thrombectomy than the nearest hospital.{needleLine}</Text>
          </div>
        ) : (
          <Text as="p" color="secondary">
            {savedGroin > 0
              ? `Thrombectomy ${savedGroin} min sooner than the nearest hospital.${needleLine}`
              : savedGroin === 0
                ? `Same time to thrombectomy as the nearest hospital.${needleLine}`
                : `Thrombectomy ${Math.abs(savedGroin)} min later than the nearest hospital.${needleLine}`}
          </Text>
        )}
        <div className="flex flex-wrap gap-2">
          {decision.lvo_suspected && <Badge variant="error" label="Suspected large-vessel occlusion" />}
          {pLvo && <Badge label={pLvo} />}
          {byAir && <Badge variant="info" label="🚁 Helicopter recommended" />}
          {!decision.lysis_possible && <Badge variant="warning" label="No thrombolysis: outside the window or on anticoagulants" />}
          {flags
            .filter((f) => f !== 'anticoagulated_no_lysis' && f !== 'lysis_window_closed') // covered by the badge above
            .map((f) => (
              <Badge key={f} variant="warning" label={flagText(f)} />
            ))}
          {lateWindow && <Badge variant="warning" label={FLAG_TEXT.late_window_requires_advanced_imaging} />}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[300px] border-collapse">
          <caption className="sr-only">Both transport strategies compared, times in minutes or hours</caption>
          <thead>
            <tr>
              <td className="w-[34%]" />
              {strategies.map((s) => {
                const rec = s.key === decision.recommended
                return (
                  <th key={s.key} scope="col" className={cx('rounded-t-md px-3 pt-3 pb-2 text-left align-top font-normal', rec && 'bg-muted')}>
                    <div className="flex items-center gap-2">
                      <StrategySwatch strategy={s.key} />
                      <Text weight="semibold">{fmtStrategy(s.key)}</Text>
                    </div>
                    <Text as="div" type="supporting" color="secondary">
                      {STRATEGY_PLAIN[s.key]}
                    </Text>
                    <Text as="div" type="supporting" maxLines={2}>
                      {name(hmap, s.first_hospital_id)}
                      {s.thrombectomy_hospital_id !== s.first_hospital_id && `, then ${name(hmap, s.thrombectomy_hospital_id)}`}
                    </Text>
                    <Text as="div" type="supporting" color="secondary">
                      {modeLabel(s.transport_mode)}
                      {s.thrombectomy_hospital_id !== s.first_hospital_id && s.transfer_drive_min != null && `, transfer ${modeLabel(s.transfer_mode)}`}
                    </Text>
                    {rec && (
                      <div className="mt-1.5">
                        <Badge label="Recommended" />
                      </div>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => {
              const vals = strategies.map((s) => row.get(s))
              const nums = vals.filter((v): v is number => v != null)
              const best = row.compare && nums.length > 1 ? Math.min(...nums) : null
              const last = ri === rows.length - 1
              return (
                <tr key={row.label} className="border-t border-border">
                  <th scope="row" className="py-2 pr-3 text-left align-middle font-normal">
                    <Text type="supporting" color="secondary">
                      {row.label}
                    </Text>
                  </th>
                  {strategies.map((s, i) => {
                    const v = vals[i]
                    const isBest = best !== null && v != null && Math.round(v) === Math.round(best)
                    return (
                      <td
                        key={s.key}
                        className={cx('px-3 py-2 text-right', s.key === decision.recommended && 'bg-muted', last && s.key === decision.recommended && 'rounded-b-md')}
                      >
                        <Text hasTabularNumbers weight={isBest ? 'semibold' : 'normal'} color={v == null ? 'secondary' : 'primary'}>
                          {fmtMinutes(v)}
                        </Text>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {!compact && decision.explanation.length > 0 && (
        <div className="flex flex-col gap-2">
          <Text as="h3" type="label" color="secondary">
            Why
          </Text>
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 marker:text-secondary">
            {decision.explanation.map((line, i) => (
              <li key={i}>
                <Text>{line}</Text>
              </li>
            ))}
          </ol>
          <Text type="supporting" color="secondary">
            Fixed rules, no AI: {decision.decision_mode === 'expected' ? 'expected-time mode' : 'rule mode'}
            {decision.time_profile ? `, ${decision.time_profile} times` : ''}, constants {decision.constants_version}, routing by{' '}
            {decision.routing_provider}
          </Text>
        </div>
      )}
    </div>
  )
}
