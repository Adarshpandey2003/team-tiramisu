import type { HTMLAttributes, ReactNode } from 'react'
import { cx } from '../lib/format'
import { Eyebrow } from './Eyebrow'

export type CardTone = 'default' | 'subtle' | 'primary' | 'critical' | 'secure' | 'warn'

const toneClass: Record<CardTone, string> = {
  default: 'bg-canvas border-line',
  subtle: 'bg-surface border-line',
  primary: 'bg-primary-tint border-primary',
  critical: 'bg-critical-tint border-critical',
  secure: 'bg-secure-tint border-secure',
  warn: 'bg-warn-tint border-warn',
}

const padClass = { none: '', sm: 'p-3', md: 'p-4', lg: 'p-6' } as const

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** Eyebrow label text, e.g. "Routing decision". */
  eyebrow?: ReactNode
  /** Eyebrow number, e.g. 2 -> "· 02 ·". */
  index?: number | string
  /** Mono headline under the eyebrow. */
  title?: ReactNode
  /** Right-aligned header slot (chips, buttons). */
  actions?: ReactNode
  tone?: CardTone
  padding?: keyof typeof padClass
}

/** 8px-radius bordered panel with optional eyebrow/title/actions header. */
export function Card({
  eyebrow,
  index,
  title,
  actions,
  tone = 'default',
  padding = 'md',
  className,
  children,
  ...rest
}: CardProps) {
  const hasHeader = eyebrow !== undefined || title !== undefined || actions !== undefined
  return (
    <section className={cx('rounded-card border', toneClass[tone], padClass[padding], className)} {...rest}>
      {hasHeader && (
        <header className={cx('flex items-start justify-between gap-3', children !== undefined && 'mb-3')}>
          <div className="min-w-0">
            {eyebrow !== undefined && <Eyebrow index={index}>{eyebrow}</Eyebrow>}
            {title !== undefined && (
              <h2 className={cx('font-mono text-base font-semibold text-ink', eyebrow !== undefined && 'mt-1')}>
                {title}
              </h2>
            )}
          </div>
          {actions !== undefined && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}
