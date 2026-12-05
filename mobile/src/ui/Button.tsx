// Astryx <Button>: primary / secondary / ghost, large touch targets for gloved hands.
import type { LucideIcon } from 'lucide-react-native'
import { ActivityIndicator, Pressable, type StyleProp, type ViewStyle } from 'react-native'
import { RADIUS, TOUCH, useTheme } from '../theme/tokens'
import { Text } from './Text'

export interface ButtonProps {
  label: string
  onPress?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  icon?: LucideIcon
  isLoading?: boolean
  isDisabled?: boolean
  /** '100%' stretches to the container. */
  width?: '100%'
  /** Icon only (the label becomes the accessibility label). */
  isIconOnly?: boolean
  style?: StyleProp<ViewStyle>
}

export function Button({ label, onPress, variant = 'secondary', size = 'md', icon: I, isLoading, isDisabled, width, isIconOnly, style }: ButtonProps) {
  const { c } = useTheme()
  const disabled = isDisabled || isLoading
  const height = size === 'lg' ? TOUCH.large : size === 'md' ? TOUCH.min : 40
  const bg = { primary: c.accentBg, secondary: c.surface, ghost: 'transparent', danger: c.error }[variant]
  const fg = { primary: c.onAccent, secondary: c.textPrimary, ghost: c.textPrimary, danger: '#ffffff' }[variant]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!isLoading }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={size === 'sm' ? 6 : 0}
      style={({ pressed }) => [
        {
          minHeight: height,
          minWidth: isIconOnly ? height : undefined,
          paddingHorizontal: isIconOnly ? 0 : size === 'sm' ? 12 : 18,
          paddingVertical: 6,
          borderRadius: RADIUS.element,
          backgroundColor: bg,
          borderWidth: variant === 'secondary' ? 1 : 0,
          borderColor: c.borderStrong,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
          opacity: disabled && !isLoading ? 0.45 : pressed ? 0.8 : 1,
          alignSelf: width ? 'stretch' : 'flex-start',
        },
        style,
      ]}
    >
      {isLoading ? <ActivityIndicator color={fg} size="small" /> : I ? <I size={isIconOnly ? 24 : 20} color={fg} /> : null}
      {!isIconOnly && (
        <Text type={size === 'sm' ? 'supporting' : 'body'} weight="semibold" style={{ color: fg, flexShrink: 1 }} align="center">
          {label}
        </Text>
      )}
    </Pressable>
  )
}
