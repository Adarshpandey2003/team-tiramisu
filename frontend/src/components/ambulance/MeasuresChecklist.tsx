import { useState } from 'react'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { cx } from '../../lib/format'

interface Measure {
  id: string
  label: string
  hint: string
}

/** Static prehospital stroke protocol (synthetic demo content, not a clinical SOP). */
export const MEASURES: Measure[] = [
  { id: 'glucose', label: 'Blood glucose (BZ) measured', hint: 'Rule out hypoglycaemia as a stroke mimic' },
  { id: 'iv', label: 'IV access placed', hint: 'Ideally in the non-paretic arm; no IM injections (lysis)' },
  { id: 'ecg', label: '12-lead ECG / monitoring', hint: 'Atrial fibrillation? Keep the monitor on during transport' },
  { id: 'bp', label: 'Blood pressure documented', hint: 'Do not lower routinely; only treat if > 220/120 mmHg' },
  { id: 'spo2', label: 'SpO₂ checked', hint: 'Oxygen only if SpO₂ < 95 %' },
  { id: 'no-anticoag', label: 'No anticoagulant or antiplatelet given', hint: 'No heparin or ASA before imaging' },
  { id: 'meds', label: 'Medication list taken along', hint: 'Especially DOAC / warfarin and time of last dose' },
  { id: 'witness', label: 'Witness phone number noted', hint: 'Crew notes only; never part of the pre-alert' },
  { id: 'head', label: 'Upper body raised 30°', hint: 'Nil by mouth (dysphagia risk)' },
  { id: 'lkw', label: 'Last known well confirmed', hint: 'Exact time with the witness, wake-up stroke?' },
]

/** Tick-off list of the static stroke protocol. Kept only in this tab (mount with `key={case.id}`). */
export function MeasuresChecklist({ index }: { index?: number }) {
  const [done, setDone] = useState<Set<string>>(() => new Set())
  const toggle = (id: string) =>
    setDone((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <Card
      index={index}
      eyebrow="Measures"
      actions={
        <Chip tone={done.size === MEASURES.length ? 'secure' : 'neutral'}>
          {done.size} / {MEASURES.length}
        </Chip>
      }
      padding="lg"
    >
      <ul className="grid gap-2 sm:grid-cols-2">
        {MEASURES.map((m) => {
          const checked = done.has(m.id)
          return (
            <li key={m.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggle(m.id)}
                className={cx(
                  'flex min-h-16 w-full items-start gap-3 rounded-card border px-3 py-2.5 text-left transition-colors',
                  checked ? 'border-secure/40 bg-secure-tint' : 'border-line bg-canvas hover:bg-surface',
                )}
              >
                <span
                  aria-hidden
                  className={cx(
                    'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border-2 text-sm font-bold',
                    checked ? 'border-secure bg-secure text-white' : 'border-line-strong bg-canvas',
                  )}
                >
                  {checked ? '✓' : ''}
                </span>
                <span className="min-w-0">
                  <span className={cx('block text-sm font-medium', checked ? 'text-secure-strong' : 'text-ink')}>{m.label}</span>
                  <span className="block text-xs text-ink-soft">{m.hint}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
