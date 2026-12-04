import { cx } from '../lib/format'

export interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint?: string
  /** Accent when on (default warn: switches are mostly "what-if" overrides such as closed roads). */
  tone?: 'warn' | 'primary' | 'secure' | 'critical'
  disabled?: boolean
  className?: string
}

const onTone = {
  warn: { card: 'border-warn/40 bg-warn-tint', track: 'border-warn bg-warn' },
  primary: { card: 'border-primary/40 bg-primary-tint', track: 'border-primary bg-primary' },
  secure: { card: 'border-secure/40 bg-secure-tint', track: 'border-secure bg-secure' },
  critical: { card: 'border-critical/40 bg-critical-tint', track: 'border-critical bg-critical' },
} as const

/** Labelled on/off switch: a full-width card row (label + optional hint) with the switch on the right. */
export function Toggle({ checked, onChange, label, hint, tone = 'warn', disabled, className }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'flex w-full items-center justify-between gap-4 rounded-card border p-3 text-left transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        checked ? onTone[tone].card : 'border-line bg-surface hover:border-line-strong',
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
          checked ? onTone[tone].track : 'border-line-strong bg-line',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 size-[18px] rounded-full bg-white shadow-sm transition-[left] motion-reduce:transition-none',
            checked ? 'left-[22px]' : 'left-0.5',
          )}
        />
      </span>
    </button>
  )
}
