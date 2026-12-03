import { cx } from '../lib/format'

export interface SegmentedOption<T extends string | number | boolean | null> {
  value: T
  label: string
  /** Tone when selected (default primary). */
  tone?: 'primary' | 'critical' | 'secure' | 'warn' | 'neutral'
}

export interface SegmentedProps<T extends string | number | boolean | null> {
  options: SegmentedOption<T>[]
  value: T | undefined
  onChange: (value: T) => void
  size?: 'sm' | 'md' | 'lg'
  /** Accessible group label. */
  label?: string
  disabled?: boolean
  block?: boolean
  className?: string
}

const selectedTone = {
  primary: 'bg-primary text-white border-primary',
  critical: 'bg-critical text-white border-critical',
  secure: 'bg-secure text-white border-secure',
  warn: 'bg-warn text-white border-warn',
  neutral: 'bg-ink text-white border-ink',
} as const

const sizeClass = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm', lg: 'h-14 min-w-14 px-5 text-lg' } as const

/** Segmented button group (RACE items 0/1/2, yes/no/unknown toggles, RACE slider presets). */
export function Segmented<T extends string | number | boolean | null>({
  options,
  value,
  onChange,
  size = 'md',
  label,
  disabled,
  block,
  className,
}: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex', block && 'flex w-full', className)}>
      {options.map((o, i) => {
        const selected = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'num -ml-px border font-semibold transition-colors first:ml-0 disabled:cursor-not-allowed disabled:opacity-50',
              i === 0 && 'rounded-l-card',
              i === options.length - 1 && 'rounded-r-card',
              block && 'flex-1',
              sizeClass[size],
              selected
                ? cx(selectedTone[o.tone ?? 'primary'], 'relative z-10')
                : 'border-line bg-canvas text-ink-soft hover:bg-surface hover:text-ink',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
