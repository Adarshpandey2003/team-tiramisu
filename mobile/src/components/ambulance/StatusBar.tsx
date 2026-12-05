// RN rebuild of team-tiramisu/frontend/src/components/ambulance/StatusBar.tsx: the next status step, calling back
// on the way, vitals while the map shows, and the assistant's round button at the right end.
import { useQueryClient } from '@tanstack/react-query'
import { Ambulance, Check, HeartPulse, Hospital, MapPin, Phone, type LucideIcon } from 'lucide-react-native'
import { useState, type ReactNode } from 'react'
import { Linking, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { postStatus } from '../../shared/api/client'
import type { Case, CaseStatus, StatusEvent } from '../../shared/api/types'
import { upsertCase } from '../../shared/components/ambulance/caseCache'
import { errorText } from '../../shared/components/ambulance/InlineError'
import { fmtTime } from '../../shared/lib/format'
import { useTheme } from '../../theme/tokens'
import { Button } from '../../ui/Button'
import { Text } from '../../ui/Text'

/** The one status step that comes next, by where the case stands; nothing once the patient is handed over. */
const NEXT: Partial<Record<CaseStatus, { event: StatusEvent; label: string; icon: LucideIcon }>> = {
  new: { event: 'on_scene', label: 'Arrived on scene', icon: MapPin },
  dispatched: { event: 'on_scene', label: 'Arrived on scene', icon: MapPin },
  on_scene: { event: 'transporting', label: 'Start transport', icon: Ambulance },
  transporting: { event: 'arrived', label: 'Arrived at hospital', icon: Hospital },
}

/**
 * The crew's big buttons (POST /api/cases/{id}/status): the next step, calling back while on the way, and, given
 * onVitals (the map is showing), opening the vitals once the patient is with the crew.
 */
export function StatusBar({ c, onVitals, assistant }: { c: Case; onVitals?: () => void; assistant?: ReactNode }) {
  const { c: col } = useTheme()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const next = NEXT[c.status]
  // Calling back only helps on the way: on scene and on transport the patient is with the crew.
  const toPatient = c.status === 'new' || c.status === 'dispatched'
  const vitals = !toPatient && onVitals
  const phone = c.callback_number?.replace(/[^\d+]/g, '')

  const send = async (event: StatusEvent) => {
    setBusy(true)
    setError(null)
    try {
      upsertCase(qc, await postStatus(c.id, event))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ borderTopWidth: 1, borderColor: col.border, backgroundColor: col.surface, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10 + insets.bottom, gap: 8 }}>
      {error && (
        <Text type="supporting" align="center" style={{ color: col.textError }} accessibilityRole="alert">
          Status not sent: {error}
        </Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, flexDirection: 'row', gap: 10 }} accessibilityLabel="Case actions">
          <View style={{ flex: 1 }}>
            {next ? (
              <Button size="lg" width="100%" variant="primary" icon={next.icon} label={next.label} isLoading={busy} onPress={() => void send(next.event)} />
            ) : (
              <Button size="lg" width="100%" variant="ghost" icon={Check} label={`Handed over ${fmtTime(c.timestamps.arrived)}`} isDisabled />
            )}
          </View>
          {toPatient && (
            <View style={{ flex: 1 }}>
              <Button
                size="lg"
                width="100%"
                variant="secondary"
                icon={Phone}
                label={phone ? 'Call patient' : 'No phone number'}
                isDisabled={!phone}
                onPress={phone ? () => void Linking.openURL(`tel:${phone}`) : undefined}
              />
            </View>
          )}
          {vitals && (
            <View style={{ flex: 1 }}>
              <Button size="lg" width="100%" variant="secondary" icon={HeartPulse} label="Update vitals" onPress={vitals} />
            </View>
          )}
        </View>
        {assistant}
      </View>
    </View>
  )
}
