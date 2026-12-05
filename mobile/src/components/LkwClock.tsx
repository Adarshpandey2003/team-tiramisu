// RN rebuild of team-tiramisu/frontend/src/components/LkwClock.tsx (same props, phases and copy).
import { View } from 'react-native'
import { useNow } from '../shared/hooks/useNow'
import { fmtElapsed, fmtMinutes, fmtTime, toMs } from '../shared/lib/format'
import { useTheme } from '../theme/tokens'
import { ProgressBar } from '../ui/Misc'
import { Text, type TextType } from '../ui/Text'

export interface LkwClockProps {
  /** Last-known-well as ISO string; null = unknown (shows dashes). */
  lkwIso: string | null | undefined
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Label above the clock. */
  label?: string
  /** Lysis window in minutes (default 270 = 4.5 h). */
  windowMin?: number
  /** Only the digits (e.g. inline in a toolbar). */
  bare?: boolean
  /** External clock (epoch ms) to sync several components; default ticks every second. */
  now?: number
}

const DIGITS: Record<NonNullable<LkwClockProps['size']>, TextType> = { sm: 'large', md: 'display-3', lg: 'display-2', xl: 'display-1' }

const WARN_BEFORE_MIN = 90 // the last 90 min of the lysis window

export type LkwPhase = 'unknown' | 'ok' | 'warn' | 'closed'

export function lkwPhase(lkwIso: string | null | undefined, now: number, windowMin = 270): LkwPhase {
  const ms = lkwIso ? toMs(lkwIso) : NaN
  if (!Number.isFinite(ms)) return 'unknown'
  const left = windowMin - (now - ms) / 60000
  return left <= 0 ? 'closed' : left <= WARN_BEFORE_MIN ? 'warn' : 'ok'
}

/**
 * The brand element: time since the patient was last known well, against the 4.5 h thrombolysis window.
 * The state is spelled out in the caption, never carried by colour alone.
 */
export function LkwClock({ lkwIso, size = 'lg', label = 'Since last known well', windowMin = 270, bare, now: nowProp }: LkwClockProps) {
  const { c } = useTheme()
  const ticking = useNow(nowProp === undefined ? 1000 : 0)
  const now = nowProp ?? ticking
  const lkwMs = lkwIso ? toMs(lkwIso) : NaN
  const known = Number.isFinite(lkwMs)
  const elapsedMs = known ? Math.max(0, now - lkwMs) : NaN
  const elapsedMin = elapsedMs / 60000
  const remainingMin = windowMin - elapsedMin
  const phase = lkwPhase(lkwIso, now, windowMin)

  const tone = { unknown: c.textSecondary, ok: c.textPrimary, warn: c.textPrimary, closed: c.textError }[phase]
  const caption = {
    unknown: 'Unknown. Ask when the patient was last seen well.',
    ok: `Thrombolysis window: ${fmtMinutes(remainingMin)} left`,
    warn: `Thrombolysis window closing: ${fmtMinutes(remainingMin)} left`,
    closed: 'Thrombolysis window (4.5 h) has closed. Thrombectomy stays possible up to 24 h.',
  }[phase]
  const a11y = `${label}: ${known ? fmtElapsed(elapsedMs) : 'unknown'}`

  const clock = (
    <Text type={DIGITS[size]} weight={size === 'sm' ? 'semibold' : undefined} hasTabularNumbers style={{ color: tone }}>
      {known ? fmtElapsed(elapsedMs) : '--:--:--'}
    </Text>
  )

  if (bare) return <View accessibilityRole="timer" accessibilityLabel={a11y}>{clock}</View>

  return (
    <View accessibilityRole="timer" accessibilityLabel={a11y} style={{ gap: 6, minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <Text type="label" color="secondary">
          {label}
        </Text>
        {known && (
          <Text type="supporting" color="secondary" hasTabularNumbers>
            Last known well {fmtTime(lkwMs)}
          </Text>
        )}
      </View>
      {clock}
      <ProgressBar
        label="Thrombolysis window used"
        value={known ? Math.min(windowMin, elapsedMin) : 0}
        max={windowMin}
        variant={({ unknown: 'neutral', ok: 'accent', warn: 'warning', closed: 'error' } as const)[phase]}
      />
      <Text type="supporting" style={{ color: phase === 'warn' ? c.onWarningMuted : phase === 'closed' ? c.textError : c.textSecondary }}>
        {caption}
      </Text>
    </View>
  )
}
