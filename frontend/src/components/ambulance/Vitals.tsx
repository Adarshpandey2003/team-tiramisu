import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Text } from '@astryxdesign/core/Text'
import type { VitalSigns } from '../../api/types'
import { Group } from '../ui/Pane'

type Status = { type: 'error' | 'warning'; message?: string } | undefined
type Key = keyof VitalSigns

// Demo thresholds for the stroke pathway (the old protocol list's), not a clinical standard.
const sugarStatus = (v: number | undefined): Status =>
  v === undefined
    ? undefined
    : v < 60
      ? { type: 'error', message: 'Low: treat it first. Low sugar can look like a stroke.' }
      : v > 400
        ? { type: 'warning', message: 'Very high: this can look like a stroke too.' }
        : undefined
const oxygenStatus = (v: number | undefined): Status => (v !== undefined && v < 95 ? { type: 'warning', message: 'Below 95 %: give oxygen.' } : undefined)
const pressureStatus = (sys: number, dia: number): Status =>
  sys > 220 || dia > 120
    ? { type: 'error', message: 'Above 220/120: lower it, carefully.' }
    : sys > 185 || dia > 110
      ? { type: 'warning', message: 'Above 185/110: thrombolysis needs it lower.' }
      : undefined

/** Blood sugar, SpO₂ and blood pressure, checked against the stroke thresholds as they are typed. */
export function Vitals({ value: v, onChange }: { value: VitalSigns; onChange: (next: VitalSigns) => void }) {
  // Clearing a field reports null at run time, whatever the type says.
  const set = (k: Key) => (n: number | null) => onChange({ ...v, [k]: Number.isFinite(n) ? n : undefined })
  const bp = pressureStatus(v.sys ?? 0, v.dia ?? 0)

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <NumberInput label="Blood sugar" units="mg/dL" size="lg" min={10} max={1000} isIntegerOnly hasClear value={v.sugar} onChange={set('sugar')} status={sugarStatus(v.sugar)} />
        <NumberInput label="SpO₂" units="%" size="lg" min={50} max={100} isIntegerOnly hasClear value={v.spo2} onChange={set('spo2')} status={oxygenStatus(v.spo2)} />
      </div>
      <Group label="Blood pressure">
        <div className="grid grid-cols-2 gap-4">
          <NumberInput label="Systolic" units="mmHg" size="lg" min={40} max={300} isIntegerOnly hasClear value={v.sys} onChange={set('sys')} status={bp} />
          <NumberInput label="Diastolic" units="mmHg" size="lg" min={20} max={200} isIntegerOnly hasClear value={v.dia} onChange={set('dia')} status={bp && { type: bp.type }} />
        </div>
      </Group>
      <Text type="supporting" color="secondary">
        Kept on this tablet for the handover. The pre-alert does not carry vitals yet.
      </Text>
    </div>
  )
}
