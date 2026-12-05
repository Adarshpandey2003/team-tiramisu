// Astryx <Text> in React Native: the same type scale, weights and colour names the web components use.
import { Text as RNText, type StyleProp, type TextProps as RNTextProps, type TextStyle } from 'react-native'
import { useFont, useTheme, type ColorName } from '../theme/tokens'

export type TextType = 'display-1' | 'display-2' | 'display-3' | 'large' | 'body' | 'supporting' | 'label' | 'code'
export type TextWeight = 'normal' | 'medium' | 'semibold' | 'bold'
export type TextColor = 'primary' | 'secondary' | 'disabled' | 'inherit' | ColorName

const SIZE: Record<TextType, { fontSize: number; lineHeight: number }> = {
  'display-1': { fontSize: 46, lineHeight: 52 },
  'display-2': { fontSize: 38, lineHeight: 44 },
  'display-3': { fontSize: 30, lineHeight: 36 },
  large: { fontSize: 19, lineHeight: 26 },
  body: { fontSize: 16, lineHeight: 23 },
  supporting: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 13, lineHeight: 18 },
  code: { fontSize: 13, lineHeight: 18 },
}

const FAMILY = { normal: 'regular', medium: 'medium', semibold: 'semibold', bold: 'bold' } as const

export interface TextProps extends Omit<RNTextProps, 'style'> {
  type?: TextType
  weight?: TextWeight
  color?: TextColor
  hasTabularNumbers?: boolean
  maxLines?: number
  align?: TextStyle['textAlign']
  style?: StyleProp<TextStyle>
}

export function Text({ type = 'body', weight, color = 'primary', hasTabularNumbers, maxLines, align, style, ...rest }: TextProps) {
  const { c } = useTheme()
  const display = type.startsWith('display')
  const w: TextWeight = weight ?? (display ? 'semibold' : type === 'label' ? 'medium' : 'normal')
  const font = useFont(type === 'code' ? (w === 'semibold' || w === 'bold' ? 'monoSemibold' : 'mono') : FAMILY[w])
  const tone =
    color === 'inherit'
      ? undefined
      : color === 'primary'
        ? c.textPrimary
        : color === 'secondary'
          ? c.textSecondary
          : color === 'disabled'
            ? c.textDisabled
            : c[color]
  return (
    <RNText
      numberOfLines={maxLines}
      {...rest}
      style={[
        SIZE[type],
        font,
        { textAlign: align },
        tone ? { color: tone } : null,
        hasTabularNumbers || display ? { fontVariant: ['tabular-nums'] } : null,
        style,
      ]}
    />
  )
}
