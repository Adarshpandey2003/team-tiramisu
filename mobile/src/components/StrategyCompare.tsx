// RN rebuild of team-tiramisu/frontend/src/components/StrategyCompare.tsx: same rows, flags, copy and helpers;
// the <table> becomes a three-column grid of Views.
import { View } from 'react-native'
import type { Decision, Hospital, StrategyResult, TransportMode } from '../shared/api/types'
import { useHospitalMap } from '../shared/hooks/useHospitals'
import { fmtMinutes, fmtStrategy, STRATEGY_PLAIN } from '../shared/lib/format'
import { RADIUS, useTheme } from '../theme/tokens'
import { Badge } from '../ui/Badge'
import { Text } from '../ui/Text'

export interface StrategyCompareProps {
  decision: Decision | null | undefined
  /** Hospital lookup; defaults to `useHospitalMap()`. */
  hospitals?: Record<string, Hospital>
  /** Compact: drive, thrombolysis and thrombectomy rows only, no "why" list. */
  compact?: boolean
  /** Hide the big "minutes sooner" figure. */
  hideSaved?: boolean
  /** Dim stale data while a newer decision loads. */
  loading?: boolean
  /** Shown when there is no decision yet. */
  emptyText?: string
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

/** The line style each strategy has on the maps: solid blue = mothership, dashed grey = drip-and-ship. */
export function StrategySwatch({ strategy }: { strategy: string }) {
  const { c } = useTheme()
  return strategy === 'mothership' ? (
    <View style={{ width: 20, borderTopWidth: 3, borderColor: c.info }} />
  ) : (
    <View style={{ width: 20, borderTopWidth: 2, borderStyle: 'dashed', borderColor: c.grayVivid }} />
  )
}

const name = (hmap: Record<string, Hospital>, id: string) => hmap[id]?.name ?? id

/**
 * Drip-and-ship versus mothership for one decision: where to go and why, in plain words, with the
 * deterministic engine's explanation. The recommended column is shaded and marked.
 */
export function StrategyCompare({ decision, hospitals, compact, hideSaved, loading, emptyText }: StrategyCompareProps) {
  const { c } = useTheme()
  const fallbackMap = useHospitalMap()
  const hmap = hospitals ?? fallbackMap

  if (!decision) return <Text color="secondary">{emptyText ?? 'No routing decision yet.'}</Text>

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
    decision.lysis_possible && savedNeedle !== 0 ? ` Thrombolysis ${Math.abs(savedNeedle)} min ${savedNeedle > 0 ? 'sooner' : 'later'}.` : ''

  const recBg = (s: StrategyResult) => (s.key === decision.recommended ? c.muted : 'transparent')

  return (
    <View style={{ gap: 16, opacity: loading ? 0.6 : 1 }} accessibilityState={{ busy: !!loading }}>
      <View style={{ gap: 8 }}>
        <Text type="large" weight="semibold">
          {headline}
        </Text>
        {!hideSaved && !compact && savedGroin > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 12 }}>
            <Text type="display-3" hasTabularNumbers>
              {savedGroin} min
            </Text>
            <Text color="secondary" style={{ flexShrink: 1 }}>
              sooner to thrombectomy than the nearest hospital.{needleLine}
            </Text>
          </View>
        ) : (
          <Text color="secondary">
            {savedGroin > 0
              ? `Thrombectomy ${savedGroin} min sooner than the nearest hospital.${needleLine}`
              : savedGroin === 0
                ? `Same time to thrombectomy as the nearest hospital.${needleLine}`
                : `Thrombectomy ${Math.abs(savedGroin)} min later than the nearest hospital.${needleLine}`}
          </Text>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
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
        </View>
      </View>

      <View accessibilityLabel="Both transport strategies compared, times in minutes or hours">
        <View style={{ flexDirection: 'row' }}>
          <View style={{ width: '30%' }} />
          {strategies.map((s) => {
            const rec = s.key === decision.recommended
            return (
              <View key={s.key} style={{ flex: 1, padding: 8, gap: 2, backgroundColor: recBg(s), borderTopLeftRadius: RADIUS.inner, borderTopRightRadius: RADIUS.inner }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <StrategySwatch strategy={s.key} />
                  <Text weight="semibold" style={{ flexShrink: 1 }}>
                    {fmtStrategy(s.key)}
                  </Text>
                </View>
                <Text type="supporting" color="secondary">
                  {STRATEGY_PLAIN[s.key]}
                </Text>
                <Text type="supporting" maxLines={3}>
                  {name(hmap, s.first_hospital_id)}
                  {s.thrombectomy_hospital_id !== s.first_hospital_id ? `, then ${name(hmap, s.thrombectomy_hospital_id)}` : ''}
                </Text>
                <Text type="supporting" color="secondary">
                  {modeLabel(s.transport_mode)}
                  {s.thrombectomy_hospital_id !== s.first_hospital_id && s.transfer_drive_min != null ? `, transfer ${modeLabel(s.transfer_mode)}` : ''}
                </Text>
                {rec && (
                  <View style={{ marginTop: 4 }}>
                    <Badge label="Recommended" />
                  </View>
                )}
              </View>
            )
          })}
        </View>
        {rows.map((row) => {
          const vals = strategies.map((s) => row.get(s))
          const nums = vals.filter((v): v is number => v != null)
          const best = row.compare && nums.length > 1 ? Math.min(...nums) : null
          return (
            <View key={row.label} style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: c.border }}>
              <View style={{ width: '30%', paddingVertical: 8, paddingRight: 8, justifyContent: 'center' }}>
                <Text type="supporting" color="secondary">
                  {row.label}
                </Text>
              </View>
              {strategies.map((s, i) => {
                const v = vals[i]
                const isBest = best !== null && v != null && Math.round(v) === Math.round(best)
                return (
                  <View key={s.key} style={{ flex: 1, paddingVertical: 8, paddingHorizontal: 8, alignItems: 'flex-end', justifyContent: 'center', backgroundColor: recBg(s) }}>
                    <Text hasTabularNumbers weight={isBest ? 'semibold' : 'normal'} color={v == null ? 'secondary' : 'primary'}>
                      {fmtMinutes(v)}
                    </Text>
                  </View>
                )
              })}
            </View>
          )
        })}
      </View>

      {!compact && decision.explanation.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text type="label" color="secondary">
            Why
          </Text>
          {decision.explanation.map((line, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
              <Text color="secondary" hasTabularNumbers>
                {i + 1}.
              </Text>
              <Text style={{ flex: 1 }}>{line}</Text>
            </View>
          ))}
          <Text type="supporting" color="secondary">
            Fixed rules, no AI: {decision.decision_mode === 'expected' ? 'expected-time mode' : 'rule mode'}
            {decision.time_profile ? `, ${decision.time_profile} times` : ''}, constants {decision.constants_version}, routing by {decision.routing_provider}
          </Text>
        </View>
      )}
    </View>
  )
}
