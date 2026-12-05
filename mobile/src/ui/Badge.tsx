// Astryx <Badge>: a small status chip. The label always says the state (never colour alone).
import { View } from 'react-native'
import { RADIUS, useTheme } from '../theme/tokens'
import { Text } from './Text'

export type BadgeVariant = 'neutral' | 'info' | 'success' | 'warning' | 'error'

export function Badge({ label, variant = 'neutral' }: { label: string; variant?: BadgeVariant }) {
  const { c } = useTheme()
  const [bg, fg] = {
    neutral: [c.muted, c.textPrimary],
    info: [c.infoMuted, c.onInfoMuted],
    success: [c.successMuted, c.onSuccessMuted],
    warning: [c.warningMuted, c.onWarningMuted],
    error: [c.errorMuted, c.onErrorMuted],
  }[variant]
  return (
    <View
      style={{
        backgroundColor: bg,
        borderRadius: RADIUS.inner,
        paddingHorizontal: 8,
        paddingVertical: 3,
        alignSelf: 'flex-start',
        borderWidth: variant === 'neutral' ? 1 : 0,
        borderColor: c.border,
      }}
    >
      <Text type="supporting" weight="medium" style={{ color: fg }}>
        {label}
      </Text>
    </View>
  )
}
