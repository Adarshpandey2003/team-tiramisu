import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from '../lib/format'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'critical' | 'secure' | 'danger-outline'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl'

const variantClass: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-white border-primary hover:bg-primary-strong hover:border-primary-strong',
  secondary: 'bg-canvas text-ink border-line hover:bg-surface hover:border-line-strong',
  ghost: 'bg-transparent text-ink-soft border-transparent hover:bg-surface hover:text-ink',
  critical: 'bg-critical text-white border-critical hover:bg-critical-strong hover:border-critical-strong',
  secure: 'bg-secure text-white border-secure hover:bg-secure-strong hover:border-secure-strong',
  'danger-outline': 'bg-canvas text-critical border-critical/50 hover:bg-critical-tint hover:border-critical',
}

const sizeClass: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-base gap-2',
  xl: 'h-16 px-6 text-lg gap-3', // touch targets (ambulance tablet)
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** Shows a spinner and disables the button. */
  loading?: boolean
  icon?: ReactNode
  /** Full width. */
  block?: boolean
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  block,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex select-none items-center justify-center rounded-card border font-mono font-semibold transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variantClass[variant],
        sizeClass[size],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? (
        <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : (
        icon && (
          <span aria-hidden className="leading-none">
            {icon}
          </span>
        )
      )}
      {children}
    </button>
  )
}
