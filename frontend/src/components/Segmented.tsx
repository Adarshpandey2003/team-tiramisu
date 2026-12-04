import { cx } from '../lib/format'

export interface SegmentedOption<T extends string | number | boolean | null> {
  value: T
  label: string
  /**
   * Look when selected (default primary). `neutral` = solid ink; `muted` = quiet grey fill for answers that
   * should not draw the eye when chosen (e.g. "Unknown").
   */
  tone?: 'primary' | 'critical' | 'secure' | 'warn' | 'neutral' | 'muted'
  /** Native tooltip. */
  title?: string
}

export interface SegmentedProps<T extends string | number | boolean | null> {
  options: SegmentedOption<T>[]
  value: T | undefined
  onChange: (value: T) => void
  /** Height + type size: sm 32 px, md 40 px, lg 56 px (touch). */
  size?: 'sm' | 'md' | 'lg'
  /** Accessible group label. */
  label?: string
  disabled?: boolean
  /** Full width, equal-width segments with tight padding (RACE 0–9 fits a 340 px sidebar at any size). */
  block?: boolean
  className?: string
}

const selectedTone = {
  primary: 'bg-primary text-white border-primary',
  critical: 'bg-critical text-white border-critical',
  secure: 'bg-secure text-white border-secure',
  warn: 'bg-warn text-white border-warn',
  neutral: 'bg-ink text-white border-ink',
  muted: 'bg-line text-ink border-ink-muted',
} as const

const sizeClass = { sm: 'h-8 text-xs', md: 'h-10 text-sm', lg: 'h-14 text-lg' } as const
const padClass = { sm: 'px-3', md: 'px-4', lg: 'min-w-14 px-5' } as const

/**
 * Segmented button group (RACE items 0/1/2, yes/no/unknown toggles, RACE slider presets). With
 * `value === undefined` every segment shows the neutral unselected look (nothing pre-chosen).
 */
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
            title={o.title}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'num -ml-px border font-semibold transition-colors first:ml-0 disabled:cursor-not-allowed disabled:opacity-50',
              i === 0 && 'rounded-l-card',
              i === options.length - 1 && 'rounded-r-card',
              block ? 'flex-1 px-1.5' : padClass[size],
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
