// Astryx <Banner>: inline notice (never a modal, never a crash).
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { RADIUS, useTheme } from '../theme/tokens'
import { Text } from './Text'

export function Banner({
  status = 'info',
  title,
  description,
  endContent,
}: {
  status?: 'info' | 'warning' | 'error' | 'success'
  title: string
  description?: string
  endContent?: ReactNode
}) {
  const { c } = useTheme()
  const tone = {
    info: { bg: c.infoMuted, fg: c.onInfoMuted, I: Info },
    success: { bg: c.successMuted, fg: c.onSuccessMuted, I: CircleCheck },
    warning: { bg: c.warningMuted, fg: c.onWarningMuted, I: TriangleAlert },
    error: { bg: c.errorMuted, fg: c.onErrorMuted, I: CircleAlert },
  }[status]
  const I = tone.I
  return (
    <View
      accessibilityRole="alert"
      style={{ backgroundColor: tone.bg, borderRadius: RADIUS.element, padding: 12, gap: 10, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}
    >
      <I size={18} color={tone.fg} />
      <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
        <Text weight="semibold" style={{ color: tone.fg }}>
          {title}
        </Text>
        {description ? (
          <Text type="supporting" style={{ color: tone.fg }}>
            {description}
          </Text>
        ) : null}
      </View>
      {endContent}
    </View>
  )
}
