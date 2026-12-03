import { cx } from '../../lib/format'

export interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint?: string
  className?: string
}

/** Labelled on/off switch (the shared kit has no switch; Region-local). */
export function Toggle({ checked, onChange, label, hint, className }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cx(
        'flex w-full items-center justify-between gap-4 rounded-card border p-3 text-left transition-colors',
        checked ? 'border-warn/40 bg-warn-tint' : 'border-line bg-surface hover:border-line-strong',
        className,
      )}
    >
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-ink-soft">{hint}</span>}
      </span>
      <span
        aria-hidden
        className={cx(
          'relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors',
          checked ? 'border-warn bg-warn' : 'border-line-strong bg-line',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 size-[18px] rounded-full bg-white shadow-sm transition-[left]',
            checked ? 'left-[22px]' : 'left-0.5',
          )}
        />
      </span>
    </button>
  )
}
