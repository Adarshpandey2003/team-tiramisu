import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cx } from '../../lib/format'
import { ArrowRight } from './icons'

export interface RoleCardProps {
  index: number
  title: string
  /** Short role description shown in brackets, e.g. "control room". */
  subtitle: string
  description: string
  icon: ReactNode
  /** Target route; null disables the Open button (e.g. nothing to pick yet). */
  to: string | null
  /** Extra controls (unit / hospital picker) between description and button. */
  children?: ReactNode
}

/** One role on the Home page: icon tile, numbered title, description, optional picker, "Open →". */
export function RoleCard({ index, title, subtitle, description, icon, to, children }: RoleCardProps) {
  const button = 'flex h-11 w-full items-center justify-center gap-2 rounded-card border font-mono text-sm font-semibold'
  return (
    <section className="flex flex-col rounded-card border border-line bg-canvas p-5 transition-shadow hover:shadow-md">
      <div className="flex size-11 items-center justify-center rounded-card bg-primary-tint text-primary">{icon}</div>
      <h2 className="mt-4 font-mono text-lg font-bold text-ink">
        <span className="num mr-2 text-ink-muted">{index}</span>
        {title} <span className="font-semibold text-ink-soft">({subtitle})</span>
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">{description}</p>
      <div className="mt-4 flex-1">{children}</div>
      <div className="mt-4">
        {to ? (
          <Link
            to={to}
            className={cx(button, 'border-primary bg-primary text-white hover:border-primary-strong hover:bg-primary-strong')}
          >
            Open <ArrowRight />
          </Link>
        ) : (
          <span aria-disabled className={cx(button, 'cursor-not-allowed border-line bg-surface text-ink-muted')}>
            Open <ArrowRight />
          </span>
        )}
      </div>
    </section>
  )
}

export interface PickerProps<T extends { id: string }> {
  label: string
  items: T[] | undefined
  value: string
  onChange: (id: string) => void
  render: (item: T) => string
  /** Optional <optgroup> label per item (items must already be sorted by group). */
  group?: (item: T) => string
  loading: boolean
  /** Message shown instead of the select when nothing can be loaded. */
  error: string | null
}

/** Labelled native select with loading / error states (units and hospitals). */
export function Picker<T extends { id: string }>({
  label,
  items,
  value,
  onChange,
  render,
  group,
  loading,
  error,
}: PickerProps<T>) {
  const option = (it: T) => (
    <option key={it.id} value={it.id}>
      {render(it)}
    </option>
  )
  const groups = new Map<string, T[]>()
  if (group) for (const it of items ?? []) groups.set(group(it), [...(groups.get(group(it)) ?? []), it])
  const id = `pick-${label.toLowerCase().replace(/\W+/g, '-')}`
  return (
    <div>
      <label htmlFor={id} className="eyebrow mb-1.5 block text-ink-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={loading || !items?.length}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full truncate rounded-card border border-line bg-canvas px-3 font-mono text-[13px] text-ink hover:border-line-strong disabled:bg-surface disabled:text-ink-muted"
      >
        {loading && <option>Loading…</option>}
        {!loading && !items?.length && <option>{error ? 'Unavailable' : 'None found'}</option>}
        {group
          ? [...groups].map(([g, list]) => (
              <optgroup key={g} label={g}>
                {list.map(option)}
              </optgroup>
            ))
          : items?.map(option)}
      </select>
      {error && <p className="mt-1.5 text-xs text-critical">{error}</p>}
    </div>
  )
}
