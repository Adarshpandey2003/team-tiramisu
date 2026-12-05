// RN rebuild of team-tiramisu/frontend/src/components/ambulance/PatientDetails.tsx (same sections and copy).
import { CircleAlert, TriangleAlert } from 'lucide-react-native'
import { View } from 'react-native'
import type { Case } from '../../shared/api/types'
import type { Anticoag, Race } from '../../shared/components/ambulance/useRace'
import { mimicLabel, STROKE_SIGNS } from '../../shared/lib/format'
import { RADIUS, useTheme } from '../../theme/tokens'
import { Icon } from '../../ui/Icon'
import { Group, Muted } from '../../ui/Pane'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { Text } from '../../ui/Text'
import { LkwClock } from '../LkwClock'
import { LkwOverride } from './LkwOverride'

/** The on-scene column: the clock, who the patient is, what is known about them, and what the caller saw. */
export function PatientDetails({ c, race }: { c: Case; race: Race }) {
  const { c: col } = useTheme()
  const reported = STROKE_SIGNS.filter((s) => c.extraction?.stroke_signs[s.key] === true)
  const mimics = c.extraction?.stroke_mimic_hints ?? []
  const onset = c.extraction?.wake_up_stroke
    ? 'Woke up with the symptoms, so the onset time is unknown.'
    : c.extraction?.onset_witnessed
      ? 'Someone saw it start.'
      : null
  const chip = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, minHeight: 52, backgroundColor: col.muted, borderRadius: RADIUS.element, paddingHorizontal: 14, paddingVertical: 8 }

  return (
    <View style={{ gap: 24 }}>
      <Muted>
        <LkwClock lkwIso={race.draft.lkw ?? c.lkw_iso} size="lg" />
        {onset && <Text color="secondary">{onset}</Text>}
      </Muted>

      <View>
        <Text type="label" color="secondary">
          Age
        </Text>
        <Text type="large" weight="semibold" hasTabularNumbers>
          {c.age !== null ? `${c.age} years` : 'Unknown'}
        </Text>
      </View>

      <Group label="Medical history">
        <Text weight="semibold">Blood thinners</Text>
        <SegmentedControl
          label="Blood thinners"
          value={race.draft.anticoag}
          onChange={(v) => race.setAnticoag(v as Anticoag)}
          items={[
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
            { value: 'unknown', label: 'Unknown' },
          ]}
        />
        <Text type="supporting" color="secondary">
          DOAC, warfarin or heparin usually rule out thrombolysis.
        </Text>
        {mimics.map((m) => (
          <View key={m} style={chip}>
            <Icon icon={TriangleAlert} size="sm" color="onWarningMuted" />
            <Text weight="medium" style={{ flex: 1 }}>
              From the call: {mimicLabel(m)}
            </Text>
          </View>
        ))}
      </Group>

      <Group label="The caller reported">
        {reported.length > 0 ? (
          <View style={{ gap: 8 }}>
            {reported.map((s) => (
              <View key={s.key} style={chip}>
                <Icon icon={CircleAlert} size="sm" color="error" />
                <Text weight="semibold">{s.label}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text color="secondary">No stroke signs were reported on the call.</Text>
        )}
      </Group>

      <LkwOverride serverLkw={c.lkw_iso} override={race.draft.lkw} pending={false} onChange={race.setLkw} />
    </View>
  )
}
