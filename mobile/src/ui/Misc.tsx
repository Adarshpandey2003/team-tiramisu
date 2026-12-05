// Small Astryx pieces: <Spinner>, <StatusDot>, <ProgressBar>, <Divider>.
import { ActivityIndicator, View } from 'react-native'
import { RADIUS, useTheme } from '../theme/tokens'

export function Spinner({ size = 'sm', label }: { size?: 'sm' | 'lg'; label?: string }) {
  const { c } = useTheme()
  return <ActivityIndicator accessibilityLabel={label} size={size === 'sm' ? 'small' : 'large'} color={c.textSecondary} />
}

export type DotVariant = 'neutral' | 'success' | 'warning' | 'error'

export function StatusDot({ variant, label }: { variant: DotVariant; label?: string }) {
  const { c } = useTheme()
  const bg = { neutral: c.textDisabled, success: c.success, warning: c.warning, error: c.error }[variant]
  return <View accessibilityLabel={label} style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: bg }} />
}

export function ProgressBar({ value, max = 1, variant = 'accent', label }: { value: number; max?: number; variant?: 'neutral' | 'accent' | 'warning' | 'error' | 'success'; label?: string }) {
  const { c } = useTheme()
  const fill = { neutral: c.textDisabled, accent: c.accentBg, warning: c.warning, error: c.error, success: c.success }[variant]
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}
      style={{ height: 8, borderRadius: RADIUS.full, backgroundColor: c.borderStrong, overflow: 'hidden' }}
    >
      <View style={{ width: `${pct * 100}%`, height: '100%', backgroundColor: fill, borderRadius: RADIUS.full }} />
    </View>
  )
}

export function Divider() {
  const { c } = useTheme()
  return <View style={{ height: 1, backgroundColor: c.border }} />
}
