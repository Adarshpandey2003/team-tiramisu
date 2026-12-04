import type { ReactNode } from 'react'
import { cx } from '../lib/format'

export type ChipTone = 'neutral' | 'primary' | 'critical' | 'secure' | 'warn'

const toneClass: Record<ChipTone, { soft: string; solid: string; dot: string }> = {
  neutral: { soft: 'bg-surface text-ink-soft border-line', solid: 'bg-ink text-white border-ink', dot: 'bg-ink-muted' },
  primary: {
    soft: 'bg-primary-tint text-primary border-primary/30',
    solid: 'bg-primary text-white border-primary',
    dot: 'bg-primary',
  },
  critical: {
    soft: 'bg-critical-tint text-critical border-critical/30',
    solid: 'bg-critical text-white border-critical',
    dot: 'bg-critical',
  },
  secure: {
    soft: 'bg-secure-tint text-secure border-secure/30',
    solid: 'bg-secure text-white border-secure',
    dot: 'bg-secure',
  },
  warn: { soft: 'bg-warn-tint text-warn-strong border-warn/30', solid: 'bg-warn text-white border-warn', dot: 'bg-warn' },
}

export interface ChipProps {
  tone?: ChipTone
  /** `solid` = filled colour (e.g. "CRITICAL"), default `soft` = tinted. */
  variant?: 'soft' | 'solid'
  size?: 'sm' | 'md'
  /** Leading coloured dot. */
  dot?: boolean
  icon?: ReactNode
  title?: string
  className?: string
  children: ReactNode
}

/** Pill status chip. */
export function Chip({
  tone = 'neutral',
  variant = 'soft',
  size = 'sm',
  dot,
  icon,
  title,
  className,
  children,
}: ChipProps) {
  const t = toneClass[tone]
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border font-mono font-medium',
        size === 'sm' ? 'h-6 px-2.5 text-[11px]' : 'h-7 px-3 text-xs',
        variant === 'solid' ? t.solid : t.soft,
        className,
      )}
    >
      {dot && <span aria-hidden className={cx('size-1.5 rounded-full', variant === 'solid' ? 'bg-white' : t.dot)} />}
      {icon && (
        <span aria-hidden className="leading-none">
          {icon}
        </span>
      )}
      {children}
    </span>
  )
}
