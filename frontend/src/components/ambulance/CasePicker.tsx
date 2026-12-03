import type { Case } from '../../api/types'
import { cx, fmtStatus, fmtTime } from '../../lib/format'

/** Large touch tabs when more than one active case is assigned to the unit. */
export function CasePicker({
  cases,
  selectedId,
  onSelect,
}: {
  cases: Case[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  return (
    <div role="tablist" aria-label="Assigned cases" className="flex gap-2 overflow-x-auto pb-1">
      {cases.map((c) => {
        const selected = c.id === selectedId
        return (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(c.id)}
            className={cx(
              'flex min-h-14 shrink-0 flex-col items-start justify-center rounded-card border px-4 py-2 text-left transition-colors',
              selected ? 'border-primary bg-primary-tint' : 'border-line bg-canvas hover:bg-surface',
            )}
          >
            <span className={cx('num text-sm font-bold', selected ? 'text-primary' : 'text-ink')}>{c.id}</span>
            <span className="max-w-56 truncate text-xs text-ink-soft">
              {c.location.text || 'Location on map'} · {fmtStatus(c.status)} · {fmtTime(c.timestamps.dispatched ?? c.timestamps.call)}
            </span>
          </button>
        )
      })}
    </div>
  )
}
