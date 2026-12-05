// Full-screen "NEW STROKE ALERT" for a case newly assigned to this unit: red, high contrast, readable at a glance.
// Acknowledge stops the alarm; "Start driving" acknowledges and opens the navigation to the patient.
import { Navigation, Siren } from 'lucide-react-native'
import { Modal, Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Unit } from '../shared/api/client'
import type { Case } from '../shared/api/types'
import { useNow } from '../shared/hooks/useNow'
import { fmtKm, toMs } from '../shared/lib/format'
import { haversineKm } from '../shared/lib/geo'
import { RADIUS } from '../theme/tokens'
import { Text } from '../ui/Text'

const RED = '#b3141f'
/** Drive estimate without roads, as DriveView: 1.3 × the straight line at 70 km/h. */
const estimateMin = (km: number) => (km * 1.3 * 60) / 70

function since(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min ago`
}

export function NewCaseAlert({
  c,
  unit,
  waiting,
  ringing,
  onAcknowledge,
  onStartDriving,
}: {
  c: Case
  unit: Unit | undefined
  waiting: number
  ringing: boolean
  onAcknowledge: () => void
  onStartDriving: () => void
}) {
  const insets = useSafeAreaInsets()
  const now = useNow(1000)
  const place = c.address_text?.trim() || c.location.text?.trim() || 'Location on the map'
  const lkwMs = c.lkw_iso ? toMs(c.lkw_iso) : NaN
  const km = unit ? haversineKm([unit.base_lat, unit.base_lng], [c.location.lat, c.location.lng]) : null
  const white = { color: '#ffffff' }

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={onAcknowledge}>
      <View style={{ flex: 1, backgroundColor: RED, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16, paddingHorizontal: 20 }}>
        <ScrollView contentContainerStyle={{ gap: 14, flexGrow: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Siren size={48} color="#ffffff" strokeWidth={2.4} />
            <Text type="display-2" weight="bold" style={[white, { flex: 1 }]} accessibilityRole="header">
              NEW STROKE ALERT
            </Text>
          </View>
          <Text type="large" weight="semibold" style={white}>
            Case {c.id}
            {waiting > 0 ? `  ·  ${waiting} more waiting` : ''}
          </Text>
          <View style={{ backgroundColor: '#ffffff', borderRadius: RADIUS.container, padding: 16, gap: 10 }}>
            <Text type="label" style={{ color: RED }}>
              PATIENT LOCATION
            </Text>
            <Text type="display-3" weight="bold" style={{ color: '#000000' }}>
              {place}
            </Text>
            <Text type="large" weight="semibold" style={{ color: '#000000' }} hasTabularNumbers>
              {Number.isFinite(lkwMs) ? `Last known well ${since(now - lkwMs)}` : 'Last known well: unknown'}
            </Text>
            {km !== null && (
              <Text type="large" style={{ color: '#000000' }} hasTabularNumbers>
                ≈ {fmtKm(km)} from the station · ≈ {Math.round(estimateMin(km))} min drive (estimate)
              </Text>
            )}
          </View>
          <Text style={[white, { opacity: 0.9 }]}>{ringing ? 'Alarm sounding (stops after 30 s or when acknowledged).' : 'Alarm stopped.'}</Text>
          <View style={{ flex: 1 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start driving to the patient"
            onPress={onStartDriving}
            style={({ pressed }) => ({ minHeight: 72, borderRadius: RADIUS.container, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 12, opacity: pressed ? 0.8 : 1 })}
          >
            <Navigation size={28} color="#ffffff" />
            <Text type="display-3" weight="bold" style={white}>
              Start driving
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Acknowledge the alert"
            onPress={onAcknowledge}
            style={({ pressed }) => ({ minHeight: 72, borderRadius: RADIUS.container, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}
          >
            <Text type="display-3" weight="bold" style={{ color: RED }}>
              Acknowledge
            </Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  )
}
