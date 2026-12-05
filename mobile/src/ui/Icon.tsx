// Astryx <Icon icon={LucideIcon}> in React Native (lucide-react-native: the same icon set as the web).
import type { LucideIcon } from 'lucide-react-native'
import { useTheme, type ColorName } from '../theme/tokens'

const SIZES = { xsm: 14, sm: 18, md: 22, lg: 26 } as const

export type IconColor = 'primary' | 'secondary' | ColorName

export function Icon({ icon: I, size = 'md', color = 'primary', rawColor }: { icon: LucideIcon; size?: keyof typeof SIZES; color?: IconColor; rawColor?: string }) {
  const { c } = useTheme()
  const tone = rawColor ?? (color === 'primary' ? c.textPrimary : color === 'secondary' ? c.textSecondary : c[color])
  return <I size={SIZES[size]} color={tone} strokeWidth={2} />
}
