// Sign-in / settings: the laptop backend's address (same Wi-Fi), a connection test, and the crew's unit.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Ambulance, BellRing, Check, Cpu, PlugZap } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AlarmPlayer } from '../alarm/AlarmPlayer'
import { DEFAULT_API_URL, normalizeBaseUrl } from '../config/backend'
import { useLlm } from '../llm/LlmProvider'
import { useSettings } from '../settings/SettingsProvider'
import { getHealth, queryKeys } from '../shared/api/client'
import { errorText } from '../shared/components/ambulance/InlineError'
import { useUnits } from '../shared/hooks/useHospitals'
import { RADIUS, TOUCH, useTheme } from '../theme/tokens'
import { Badge } from '../ui/Badge'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Form'
import { Pane } from '../ui/Pane'
import { Text } from '../ui/Text'

export default function SettingsScreen() {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const s = useSettings()
  const llm = useLlm()
  const qc = useQueryClient()
  const [url, setUrl] = useState(s.backendUrl)
  const dirty = normalizeBaseUrl(url) !== s.backendUrl
  // "Test the alarm": the new-case alarm for 4 s, to check the media volume before the shift.
  const [alarmTest, setAlarmTest] = useState(false)
  useEffect(() => {
    if (!alarmTest) return
    const id = setTimeout(() => setAlarmTest(false), 4000)
    return () => clearTimeout(id)
  }, [alarmTest])

  const health = useQuery({ queryKey: [...queryKeys.health, s.backendUrl], queryFn: ({ signal }) => getHealth(signal), retry: false })
  const units = useUnits()

  const apply = () => {
    s.setBackendUrl(url)
    // Everything cached came from the old address.
    setTimeout(() => void qc.resetQueries(), 0)
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.body }} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
      <Pane title="Backend">
        <TextField
          label="Backend address"
          value={url}
          onChange={setUrl}
          placeholder="http://192.168.1.10:8000"
          keyboardType="url"
          description={`The laptop running the Time is Brain backend, in the same Wi-Fi (uvicorn --host 0.0.0.0). Default: ${DEFAULT_API_URL}`}
          onSubmit={apply}
        />
        <Button variant={dirty ? 'primary' : 'secondary'} size="lg" width="100%" icon={PlugZap} label={dirty ? 'Save and test the connection' : 'Test the connection'} isLoading={health.isFetching} onPress={() => (dirty ? apply() : void health.refetch())} />
        {health.isSuccess ? (
          <Banner status="success" title={`Connected to ${s.backendUrl}`} description={`Language model: ${health.data.llm_provider} · routing: ${health.data.routing_provider}`} />
        ) : health.isError ? (
          <Banner status="error" title={errorText(health.error)} description="Check the address, that the phone is in the same Wi-Fi, that uvicorn listens on 0.0.0.0 and that the Windows firewall allows port 8000." />
        ) : null}
      </Pane>

      <Pane title="Unit">
        {units.isPending ? (
          <Text color="secondary">{health.isError ? 'Connect to the backend to see the units.' : 'Loading the units…'}</Text>
        ) : units.isError ? (
          <Text color="secondary">Units unavailable: {errorText(units.error)}</Text>
        ) : (
          <View style={{ gap: 8 }}>
            {units.data.map((u) => {
              const on = u.id === s.unitId
              return (
                <Pressable
                  key={u.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => s.setUnitId(u.id)}
                  style={({ pressed }) => ({
                    minHeight: TOUCH.large,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingHorizontal: 14,
                    borderRadius: RADIUS.element,
                    borderWidth: 1,
                    borderColor: on ? c.accentBg : c.borderStrong,
                    backgroundColor: on ? c.accentBg : pressed ? c.muted : c.surface,
                  })}
                >
                  <Ambulance size={20} color={on ? c.onAccent : c.textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text weight="semibold" style={{ color: on ? c.onAccent : c.textPrimary }}>
                      {u.name}
                    </Text>
                    <Text type="supporting" style={{ color: on ? c.onAccent : c.textSecondary }}>
                      {u.id}
                    </Text>
                  </View>
                  {on && <Check size={20} color={c.onAccent} />}
                </Pressable>
              )
            })}
          </View>
        )}
        <Button variant="primary" size="lg" width="100%" label={s.unitId ? `Start as ${s.unitId}` : 'Choose your unit'} isDisabled={!s.unitId} onPress={() => router.replace('/crew')} />
      </Pane>

      <Pane title="New-case alarm">
        <Text color="secondary">
          A new case for your unit sounds a loud alarm with vibration and a full-screen alert, while this app is open (the screen stays on in the crew page). The sound plays at the phone's media volume, also in silent mode. Muting the navigation voice does not mute it.
        </Text>
        <Button size="lg" width="100%" icon={BellRing} label={alarmTest ? 'Playing the alarm…' : 'Test the alarm (volume check)'} onPress={() => setAlarmTest((on) => !on)} />
        <AlarmPlayer playing={alarmTest} />
      </Pane>

      <Pane title="Case assistant">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ flex: 1 }}>MedGemma 4B on this phone</Text>
          <Badge
            variant={llm.status === 'ready' ? 'success' : llm.status === 'unsupported' ? 'warning' : 'neutral'}
            label={
              llm.status === 'ready'
                ? 'Loaded'
                : llm.status === 'unsupported'
                  ? 'Needs the dev build'
                  : llm.status === 'downloaded'
                    ? 'Downloaded, not loaded'
                    : llm.status === 'downloading'
                      ? 'Downloading'
                      : 'Not on this phone'
            }
          />
        </View>
        <Button size="lg" width="100%" icon={Cpu} label="Manage the on-device model" onPress={() => router.push('/model')} />
      </Pane>
    </ScrollView>
  )
}
