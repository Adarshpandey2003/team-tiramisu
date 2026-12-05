// RN rebuild of team-tiramisu/frontend/src/components/ambulance/Vitals.tsx (same thresholds and copy).
import { View } from 'react-native'
import type { VitalSigns } from '../../shared/api/types'
import { NumberInput, type FieldStatus } from '../../ui/Form'
import { Group } from '../../ui/Pane'
import { Text } from '../../ui/Text'

type Key = keyof VitalSigns

// Demo thresholds for the stroke pathway (the old protocol list's), not a clinical standard.
const sugarStatus = (v: number | undefined): FieldStatus =>
  v === undefined
    ? undefined
    : v < 60
      ? { type: 'error', message: 'Low: treat it first. Low sugar can look like a stroke.' }
      : v > 400
        ? { type: 'warning', message: 'Very high: this can look like a stroke too.' }
        : undefined
const oxygenStatus = (v: number | undefined): FieldStatus => (v !== undefined && v < 95 ? { type: 'warning', message: 'Below 95 %: give oxygen.' } : undefined)
const pressureStatus = (sys: number, dia: number): FieldStatus =>
  sys > 220 || dia > 120
    ? { type: 'error', message: 'Above 220/120: lower it, carefully.' }
    : sys > 185 || dia > 110
      ? { type: 'warning', message: 'Above 185/110: thrombolysis needs it lower.' }
      : undefined

/** Blood sugar, SpO₂ and blood pressure, checked against the stroke thresholds as they are typed. */
export function Vitals({ value: v, onChange }: { value: VitalSigns; onChange: (next: VitalSigns) => void }) {
  const set = (k: Key) => (n: number | null) => onChange({ ...v, [k]: n !== null && Number.isFinite(n) ? n : undefined })
  const bp = pressureStatus(v.sys ?? 0, v.dia ?? 0)

  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <NumberInput label="Blood sugar" units="mg/dL" min={10} max={1000} value={v.sugar} onChange={set('sugar')} status={sugarStatus(v.sugar)} />
        <NumberInput label="SpO₂" units="%" min={50} max={100} value={v.spo2} onChange={set('spo2')} status={oxygenStatus(v.spo2)} />
      </View>
      <Group label="Blood pressure">
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <NumberInput label="Systolic" units="mmHg" min={40} max={300} value={v.sys} onChange={set('sys')} status={bp} />
          <NumberInput label="Diastolic" units="mmHg" min={20} max={200} value={v.dia} onChange={set('dia')} status={bp && { type: bp.type }} />
        </View>
      </Group>
      <Text type="supporting" color="secondary">
        Kept on this phone for the handover. The pre-alert does not carry vitals yet.
      </Text>
    </View>
  )
}
