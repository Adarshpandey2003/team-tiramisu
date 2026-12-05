// Signed in (a unit chosen) -> the crew page; else the sign-in screen. Waits (briefly) for the stored settings.
import { Redirect } from 'expo-router'
import { ActivityIndicator, View } from 'react-native'
import { useSettings } from '../settings/SettingsProvider'
import { useTheme } from '../theme/tokens'

export default function Index() {
  const { c } = useTheme()
  const { unitId, loaded } = useSettings()
  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.body }}>
        <ActivityIndicator color={c.textSecondary} />
      </View>
    )
  }
  return <Redirect href={unitId ? '/crew' : '/settings'} />
}
