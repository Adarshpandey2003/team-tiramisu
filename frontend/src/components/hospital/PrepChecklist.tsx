import { cx } from '../../lib/format'
import type { ChecklistItem } from './checklist'
import type { ChecklistKey } from './useCaseLocalState'

export interface PrepChecklistProps {
  items: ChecklistItem[]
  checked: Partial<Record<ChecklistKey, boolean>>
  onToggle: (key: ChecklistKey) => void
}

/** Stroke-team preparation checklist; recommendations and reasons are deterministic (see checklist.ts). */
export function PrepChecklist({ items, checked, onToggle }: PrepChecklistProps) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {items.map((item) => {
        const on = Boolean(checked[item.key])
        return (
          <li key={item.key}>
            <label
              className={cx(
                'flex h-full cursor-pointer items-start gap-3 rounded-card border px-4 py-3 transition-colors',
                on ? 'border-secure/40 bg-secure-tint' : 'border-line bg-canvas hover:border-line-strong',
              )}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => onToggle(item.key)}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <span className={cx('font-medium', on ? 'text-secure-strong' : 'text-ink')}>{item.label}</span>
                  {item.recommended && !on && (
                    <span className="eyebrow rounded-full bg-primary-tint px-2 py-0.5 text-[10px] text-primary">
                      prepare
                    </span>
                  )}
                </span>
                <span className={cx('mt-0.5 block text-xs', item.caution ? 'text-warn-strong' : 'text-ink-soft')}>
                  {item.why}
                </span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}
