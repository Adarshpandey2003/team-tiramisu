import type { AskNextItem } from '../../api/types'
import { cx } from '../../lib/format'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { EmptyState } from '../EmptyState'

export interface AskNextListProps {
  items: AskNextItem[] | null | undefined
  /** Free-text suggestion from the model (shown only when the deterministic list is empty). */
  suggestion?: string | null
  hasResult: boolean
  index?: number
  className?: string
}

const FIELD_LABEL: Record<string, string> = {
  last_known_well: 'LKW',
  onset_witnessed: 'Onset',
  wake_up_stroke: 'Onset',
  location_text: 'Location',
  location: 'Location',
  anticoagulants: 'Anticoag.',
  age: 'Age',
  face: 'Face',
  arm: 'Arm',
  leg: 'Leg',
  speech: 'Speech',
  gaze: 'Gaze',
  vision: 'Vision',
  neglect: 'Neglect',
  stroke_mimic_hints: 'Mimic',
}
const fieldLabel = (f: string) => FIELD_LABEL[f] ?? FIELD_LABEL[f.split('.').pop() ?? ''] ?? f.replace(/_/g, ' ')

/** Deterministic checklist of what to ask next (German questions); the top item is highlighted. */
export function AskNextList({ items, suggestion, hasResult, index = 3, className }: AskNextListProps) {
  const sorted = [...(items ?? [])].sort((a, b) => a.priority - b.priority)
  return (
    <Card
      index={index}
      eyebrow="Ask next"
      className={className}
      actions={<span className="font-mono text-[11px] text-primary">Checklist</span>}
    >
      {!hasResult ? (
        <EmptyState icon="?" title="No questions yet" hint="The next questions appear once the call has been analysed." />
      ) : sorted.length === 0 ? (
        <div className="space-y-2">
          <div className="rounded-card border border-secure/25 bg-secure-tint px-3 py-2 text-sm text-secure">
            All checklist fields are covered.
          </div>
          {suggestion && <p className="text-sm text-ink-soft">Model suggests: „{suggestion}“</p>}
        </div>
      ) : (
        <ol className="space-y-2">
          {sorted.map((q, i) => (
            <li
              key={`${q.field}-${q.priority}`}
              className={cx(
                'flex items-start gap-3 rounded-card border px-3 py-2.5',
                i === 0 ? 'border-primary bg-primary text-white' : 'border-line bg-canvas text-ink',
              )}
            >
              <span
                className={cx(
                  'num mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                  i === 0 ? 'bg-white text-primary' : 'border border-line-strong text-ink-soft',
                )}
              >
                {i + 1}
              </span>
              <span lang="de" className={cx('min-w-0 flex-1', i === 0 ? 'text-[15px] font-medium' : 'text-sm')}>
                {q.question_de}
              </span>
              <Chip tone="neutral" className={cx('shrink-0', i === 0 && 'border-white/30 bg-white/15 text-white')}>
                {fieldLabel(q.field)}
              </Chip>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}
