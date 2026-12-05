// The web's components/ui/Pane: a titled column (Pane), a titled block inside it (PaneSection) and a labelled group.
import type { ReactNode } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { RADIUS, useTheme } from '../theme/tokens'
import { Text } from './Text'

export function Pane({ title, children, style }: { title: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme()
  return (
    <View style={[{ backgroundColor: c.surface, padding: 16, gap: 16, borderBottomWidth: 1, borderColor: c.border }, style]}>
      <Text type="label" color="secondary" style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>
        {title}
      </Text>
      {children}
    </View>
  )
}

export function PaneSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 12, borderTopWidth: 1, borderColor: c.border, paddingTop: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text type="large" weight="semibold">
          {title}
        </Text>
        {aside}
      </View>
      {children}
    </View>
  )
}

export function Group({ label, aside, children }: { label: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text type="label" color="secondary">
          {label}
        </Text>
        {aside}
      </View>
      {children}
    </View>
  )
}

/** The quiet grey panel the web uses for the clock and the RACE meter (`rounded-lg bg-muted p-4`). */
export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme()
  return <View style={[{ backgroundColor: c.muted, borderRadius: RADIUS.container, padding: 14, gap: 8 }, style]}>{children}</View>
}
