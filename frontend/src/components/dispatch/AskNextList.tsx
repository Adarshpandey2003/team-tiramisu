import { Icon } from '@astryxdesign/core/Icon'
import { Text } from '@astryxdesign/core/Text'
import { CircleCheck } from 'lucide-react'
import type { AskNextItem } from '../../api/types'

export interface AskNextListProps {
  items: AskNextItem[] | null | undefined
  /** Free-text suggestion from the model (shown only when the checklist is complete). */
  suggestion?: string | null
  hasResult: boolean
}

const FIELD_LABEL: Record<string, string> = {
  last_known_well: 'Last known well',
  onset_witnessed: 'Onset',
  wake_up_stroke: 'Onset',
  location_text: 'Address',
  location: 'Address',
  anticoagulants: 'Blood thinners',
  age: 'Age',
  face: 'Face',
  arm: 'Arm',
  leg: 'Leg',
  speech: 'Speech',
  gaze: 'Gaze',
  vision: 'Vision',
  neglect: 'Neglect',
  stroke_mimic_hints: 'Something else?',
}
const fieldLabel = (f: string) => FIELD_LABEL[f] ?? FIELD_LABEL[f.split('.').pop() ?? ''] ?? f.replace(/_/g, ' ')

/** The fixed checklist of what to ask next, in German for the caller; the first question stands out. */
export function AskNextList({ items, suggestion, hasResult }: AskNextListProps) {
  const sorted = [...(items ?? [])].sort((a, b) => a.priority - b.priority)
  const [first, ...rest] = sorted

  if (!hasResult) {
    return (
      <Text as="p" color="secondary">
        The next question to ask appears here once the caller starts talking.
      </Text>
    )
  }

  if (!first) {
    return (
      <div className="flex flex-col gap-2">
        <span className="inline-flex items-center gap-2 text-success">
          <Icon icon={CircleCheck} size="sm" color="inherit" />
          <Text weight="medium" color="inherit">
            Everything on the checklist is covered
          </Text>
        </span>
        {suggestion && (
          <Text color="secondary">
            The model suggests: <span lang="de">„{suggestion}“</span>
          </Text>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5 rounded-lg bg-accent-bg px-4 py-3.5 text-on-accent" aria-live="polite">
        <Text type="supporting" color="inherit" className="opacity-80">
          Ask now, about {fieldLabel(first.field).toLowerCase()}
        </Text>
        <p lang="de" className="text-lg leading-snug font-medium text-on-accent">
          {first.question_de}
        </p>
      </div>
      {rest.length > 0 && (
        <ol className="flex flex-col" start={2}>
          {rest.map((q, i) => (
            <li key={`${q.field}-${q.priority}`} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-baseline gap-2 border-b border-border py-2 last:border-b-0">
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {i + 2}
              </Text>
              <span lang="de">
                <Text>{q.question_de}</Text>
              </span>
              <Text type="supporting" color="secondary">
                {fieldLabel(q.field)}
              </Text>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
