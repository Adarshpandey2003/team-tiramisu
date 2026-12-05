// RN rebuild of team-tiramisu/frontend/src/components/ambulance/SendPreAlert.tsx (same logic and copy). The Astryx
// Selector becomes a list of hospital rows in a sheet.
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Lock } from 'lucide-react-native'
import { useMemo, useState } from 'react'
import { Modal, Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { getCase, sendPrealert } from '../../shared/api/client'
import type { Case, Hospital, RelayRecord } from '../../shared/api/types'
import { upsertCase } from '../../shared/components/ambulance/caseCache'
import { InlineError } from '../../shared/components/ambulance/InlineError'
import { fmtTime, truncateMiddle } from '../../shared/lib/format'
import { RADIUS, TOUCH, useTheme } from '../../theme/tokens'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Text } from '../../ui/Text'

const hospitalName = (hmap: Record<string, Hospital>, id: string | null | undefined) => (id ? (hmap[id]?.name ?? id) : '–')

const RECOMMENDED = 'recommended'

interface Option {
  value: string
  label: string
  description?: string
}

/**
 * "Send encrypted pre-alert to <hospital>". The backend seals the minimised payload with the target hospital's
 * public key; only that hospital can open it. Choosing another hospital (reroute) re-seals for it and deletes
 * the old alert. Mount with `key={case.id}`.
 */
export function SendPreAlert({ c, hospitals, hmap }: { c: Case; hospitals: Hospital[]; hmap: Record<string, Hospital> }) {
  const { c: col } = useTheme()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const [override, setOverride] = useState<string>('') // '' = follow the recommendation
  const [record, setRecord] = useState<RelayRecord | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [picking, setPicking] = useState(false)

  const recommendedId = c.decision?.recommended_hospital_id ?? c.target_hospital_id
  const targetId = override || recommendedId
  // where the last alert went: this session's record, else the server's view after a reload
  const sentId = record?.target_hospital_id ?? c.prealert_hospital_id ?? null
  const sentAt = record?.created_at ?? c.timestamps.prealert
  const isReroute = !!sentId && !!targetId && sentId !== targetId
  const upToDate = !!sentId && sentId === targetId
  const closed = c.status === 'closed' || c.status === 'treated'

  const options = useMemo(() => {
    const eligible = hospitals.filter((h) => h.stroke_unit || h.thrombectomy)
    const strategyIds = new Set(c.decision?.strategies.map((s) => s.first_hospital_id) ?? [])
    const rank = (h: Hospital) => (h.id === recommendedId ? 0 : strategyIds.has(h.id) ? 1 : 2)
    return eligible.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'de'))
  }, [hospitals, c.decision, recommendedId])

  const choices: Option[] = [
    { value: RECOMMENDED, label: recommendedId ? `${hospitalName(hmap, recommendedId)} (recommended)` : 'No recommendation yet' },
    ...options
      .filter((h) => h.id !== recommendedId)
      .map((h) => ({ value: h.id, label: h.name, description: h.thrombectomy ? 'Thrombectomy centre' : 'Stroke unit' })),
  ]
  const selected = override || RECOMMENDED

  const send = async () => {
    if (!targetId) return
    setSending(true)
    setError(null)
    try {
      const rec = await sendPrealert(c.id, targetId)
      setRecord(rec)
      // the ambulance room gets no prealert.* events; refresh the case for timestamps.prealert / prealert_hospital_id
      try {
        upsertCase(qc, await getCase(c.id))
      } catch {
        /* the WebSocket or the 30 s refetch will catch up */
      }
    } catch (err) {
      setError(err)
    } finally {
      setSending(false)
    }
  }

  const targetName = hospitalName(hmap, targetId)
  const label = !targetId
    ? 'Choose a hospital'
    : isReroute
      ? `Reroute the pre-alert to ${targetName}`
      : upToDate
        ? `Send again to ${targetName}`
        : `Send encrypted pre-alert to ${targetName}`

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <Text type="label" color="secondary">
          Hospital
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Hospital: ${choices.find((o) => o.value === selected)?.label ?? ''}. Change`}
          onPress={() => setPicking(true)}
          style={{
            minHeight: TOUCH.large,
            borderWidth: 1,
            borderColor: col.borderStrong,
            borderRadius: RADIUS.element,
            paddingHorizontal: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: col.surface,
          }}
        >
          <Text style={{ flex: 1 }} maxLines={2}>
            {choices.find((o) => o.value === selected)?.label}
          </Text>
          <ChevronDown size={20} color={col.textSecondary} />
        </Pressable>
      </View>

      <Modal visible={picking} transparent animationType="slide" onRequestClose={() => setPicking(false)}>
        <Pressable style={{ flex: 1, backgroundColor: col.overlay }} onPress={() => setPicking(false)} accessibilityLabel="Close" />
        <View style={{ backgroundColor: col.surface, maxHeight: '75%', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: insets.bottom + 8 }}>
          <Text type="large" weight="semibold" style={{ padding: 16 }}>
            Send the pre-alert to
          </Text>
          <ScrollView>
            {choices.map((o) => {
              const on = o.value === selected
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => {
                    setOverride(o.value === RECOMMENDED ? '' : o.value)
                    setPicking(false)
                  }}
                  style={({ pressed }) => ({
                    minHeight: TOUCH.large,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    backgroundColor: on || pressed ? col.muted : 'transparent',
                    borderTopWidth: 1,
                    borderColor: col.border,
                  })}
                >
                  <View style={{ flex: 1 }}>
                    <Text weight={on ? 'semibold' : 'normal'}>{o.label}</Text>
                    {o.description ? (
                      <Text type="supporting" color="secondary">
                        {o.description}
                      </Text>
                    ) : null}
                  </View>
                  {on && <Check size={20} color={col.textPrimary} />}
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      </Modal>

      {isReroute && (
        <Banner status="warning" title={`The pre-alert went to ${hospitalName(hmap, sentId)}`} description={`Sending now reroutes it to ${targetName} and deletes the old one.`} />
      )}

      <Button variant={upToDate ? 'secondary' : 'primary'} size="lg" width="100%" icon={Lock} label={label} isLoading={sending} isDisabled={!targetId || closed} onPress={() => void send()} />

      {error !== null && <InlineError error={error} />}

      {sentId ? (
        <View accessibilityRole="summary" style={{ gap: 4, borderRadius: RADIUS.element, backgroundColor: col.successMuted, padding: 14 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
              <Lock size={16} color={col.onSuccessMuted} />
              <Text weight="semibold" style={{ color: col.onSuccessMuted, flexShrink: 1 }}>
                Sealed for {hospitalName(hmap, sentId)}
              </Text>
            </View>
            <Text type="supporting" hasTabularNumbers style={{ color: col.onSuccessMuted }}>
              Sent {fmtTime(sentAt)}
            </Text>
          </View>
          <Text style={{ color: col.onSuccessMuted }}>Only {hospitalName(hmap, sentId)} can open it. It holds no name and no address.</Text>
          {record?.digest && (
            <Text type="supporting" style={{ color: col.onSuccessMuted }}>
              Ledger entry{' '}
              <Text type="code" style={{ color: col.onSuccessMuted }}>
                {truncateMiddle(record.digest)}
              </Text>
            </Text>
          )}
        </View>
      ) : (
        <Text type="supporting" color="secondary">
          Only {targetName} can open it. It carries RACE, the large-vessel flag, last known well, blood thinners, the arrival time and the strategy. No name, no
          address, no phone number.
        </Text>
      )}
    </View>
  )
}
