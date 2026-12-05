// Astryx <SegmentedControl>: one choice out of a few, big enough for gloves.
import { Check } from 'lucide-react-native'
import { Pressable, View } from 'react-native'
import { RADIUS, TOUCH, useTheme } from '../theme/tokens'
import { Text } from './Text'

export interface SegmentItem {
  value: string
  label: string
}

export function SegmentedControl({
  label,
  items,
  value,
  onChange,
  size = 'lg',
  isDisabled,
}: {
  /** Accessibility label of the group. */
  label: string
  items: SegmentItem[]
  value: string
  onChange: (value: string) => void
  size?: 'sm' | 'lg'
  isDisabled?: boolean
}) {
  const { c } = useTheme()
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', backgroundColor: c.muted, borderRadius: RADIUS.element, padding: 3, gap: 3, opacity: isDisabled ? 0.5 : 1 }}
    >
      {items.map((it) => {
        const on = it.value === value
        return (
          <Pressable
            key={it.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: !!isDisabled }}
            accessibilityLabel={it.label}
            disabled={isDisabled}
            onPress={() => onChange(it.value)}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: size === 'lg' ? TOUCH.min : 40,
              paddingHorizontal: 8,
              borderRadius: RADIUS.element - 2,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 4,
              backgroundColor: on ? c.surface : 'transparent',
              borderWidth: on ? 1 : 0,
              borderColor: c.borderStrong,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            {on && <Check size={14} color={c.textPrimary} />}
            <Text type={size === 'lg' ? 'body' : 'supporting'} weight={on ? 'semibold' : 'medium'} color={on ? 'primary' : 'secondary'} align="center">
              {it.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}
