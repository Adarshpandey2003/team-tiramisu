import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { Text } from '@astryxdesign/core/Text'
import { useState } from 'react'

interface Measure {
  id: string
  label: string
  hint: string
}

/** Static prehospital stroke protocol (synthetic demo content, not a clinical SOP). */
export const MEASURES: Measure[] = [
  { id: 'glucose', label: 'Blood sugar measured', hint: 'Rule out low blood sugar, which can look like a stroke' },
  { id: 'iv', label: 'IV access placed', hint: 'Ideally in the arm that is not weak; no injections into muscle' },
  { id: 'ecg', label: '12-lead ECG and monitoring', hint: 'Atrial fibrillation? Keep the monitor on during transport' },
  { id: 'bp', label: 'Blood pressure documented', hint: 'Do not lower routinely; only treat if > 220/120 mmHg' },
  { id: 'spo2', label: 'SpO₂ checked', hint: 'Oxygen only if SpO₂ < 95 %' },
  { id: 'no-anticoag', label: 'No anticoagulant or antiplatelet given', hint: 'No heparin or ASA before imaging' },
  { id: 'meds', label: 'Medication list taken along', hint: 'Especially blood thinners and the time of the last dose' },
  { id: 'witness', label: 'Witness phone number noted', hint: 'Crew notes only; never part of the pre-alert' },
  { id: 'head', label: 'Upper body raised 30°', hint: 'Nothing by mouth: swallowing may be impaired' },
  { id: 'lkw', label: 'Last known well confirmed', hint: 'Exact time with the witness; did they wake up with it?' },
]

/** Tick-off list of the static stroke protocol. Kept only in this tab (mount with `key={case.id}`). */
export function MeasuresChecklist() {
  const [done, setDone] = useState<string[]>([])
  return (
    <div className="flex flex-col gap-2">
      <Text type="supporting" color="secondary">
        {done.length} of {MEASURES.length} done. Demo protocol, not a clinical standard. Kept on this tablet only.
      </Text>
      <CheckboxList label="Protocol" isLabelHidden value={done} onChange={setDone} density="spacious" hasDividers>
        {MEASURES.map((m) => (
          <CheckboxListItem key={m.id} value={m.id} label={m.label} description={<Text type="supporting" color="secondary">{m.hint}</Text>} />
        ))}
      </CheckboxList>
    </div>
  )
}
