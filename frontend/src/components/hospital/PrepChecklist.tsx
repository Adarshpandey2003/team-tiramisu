import { Badge } from '@astryxdesign/core/Badge'
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList'
import { Text } from '@astryxdesign/core/Text'
import type { ChecklistItem } from './checklist'
import type { ChecklistKey } from './useCaseLocalState'

export interface PrepChecklistProps {
  items: ChecklistItem[]
  checked: Partial<Record<ChecklistKey, boolean>>
  onToggle: (key: ChecklistKey) => void
}

/** What the stroke team gets ready before the door opens. Items and reasons are fixed rules (see checklist.ts). */
export function PrepChecklist({ items, checked, onToggle }: PrepChecklistProps) {
  const value = items.filter((i) => checked[i.key]).map((i) => i.key)
  return (
    <div className="flex flex-col gap-2">
      <Text type="supporting" color="secondary">
        {value.length} of {items.length} ready. Ticks stay in this tab only.
      </Text>
      <CheckboxList
        label="Preparation"
        isLabelHidden
        value={value}
        onChange={(next) => {
          const changed = items.find((i) => next.includes(i.key) !== Boolean(checked[i.key]))
          if (changed) onToggle(changed.key)
        }}
        density="spacious"
        hasDividers
      >
        {items.map((item) => (
          <CheckboxListItem
            key={item.key}
            value={item.key}
            label={item.label}
            align="first-line"
            description={
              <Text type="supporting" color={item.caution ? 'inherit' : 'secondary'} className={item.caution ? 'text-on-warning-muted' : undefined}>
                {item.why}
              </Text>
            }
            endContent={item.recommended && !checked[item.key] ? <Badge variant="info" label="Prepare now" /> : undefined}
          />
        ))}
      </CheckboxList>
    </div>
  )
}
