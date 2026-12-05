// RN rebuild of team-tiramisu/frontend/src/components/RaceGauge.tsx (react-native-svg instead of DOM svg).
import { View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { useTheme } from '../theme/tokens'
import { Badge } from '../ui/Badge'
import { Text } from '../ui/Text'

export interface RaceGaugeProps {
  /** RACE total 0–9; null = not scored yet. */
  score: number | null | undefined
  /** Pixel diameter (default 140). */
  size?: number
  /** LVO threshold (default 5). */
  threshold?: number
  /** Show the verdict badge below. Default true. */
  showLabel?: boolean
}

const MAX = 9

/** Ring gauge for the RACE score 0–9 with a tick at the threshold; red from 5 (suspected large-vessel occlusion). */
export function RaceGauge({ score, size = 140, threshold = 5, showLabel = true }: RaceGaugeProps) {
  const { c } = useTheme()
  const known = score !== null && score !== undefined
  const value = known ? Math.max(0, Math.min(MAX, score)) : 0
  const lvo = known && value >= threshold
  const stroke = Math.max(8, Math.round(size / 12))
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const color = !known ? c.borderStrong : lvo ? c.error : c.textPrimary

  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      <View style={{ width: size, height: size }} accessibilityRole="image" accessibilityLabel={known ? `RACE ${value} of 9` : 'RACE not scored yet'}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: [{ rotate: '-90deg' }] }}>
          <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={c.borderStrong} strokeWidth={stroke} />
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(value / MAX) * circ} ${circ}`}
          />
          {/* threshold tick, drawn on top */}
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={c.textSecondary}
            strokeWidth={stroke + 4}
            strokeDasharray={`2 ${circ}`}
            strokeDashoffset={-(threshold / MAX) * circ}
          />
        </Svg>
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Text weight="semibold" hasTabularNumbers style={{ fontSize: size * 0.32, lineHeight: size * 0.36, color: lvo ? c.textError : known ? c.textPrimary : c.textSecondary }}>
            {known ? value : '–'}
          </Text>
          <Text color="secondary" hasTabularNumbers style={{ fontSize: Math.max(11, size * 0.09), lineHeight: Math.max(14, size * 0.12) }}>
            of 9
          </Text>
        </View>
      </View>
      {showLabel &&
        (lvo ? (
          <Badge variant="error" label="Suspected large-vessel occlusion" />
        ) : known ? (
          <Badge label={`Below ${threshold}: no large-vessel signs`} />
        ) : (
          <Badge label="Not scored yet" />
        ))}
    </View>
  )
}
