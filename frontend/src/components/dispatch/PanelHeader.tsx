import type { ReactNode } from 'react'
import { cx } from '../../lib/format'
import { Eyebrow } from '../Eyebrow'

/** Card header for full-bleed cards (`<Card padding="none">`), matching Card's own eyebrow header. */
export function PanelHeader({
  index,
  eyebrow,
  actions,
  className,
}: {
  index?: number | string
  eyebrow: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cx('flex min-h-12 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2', className)}>
      <Eyebrow index={index}>{eyebrow}</Eyebrow>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}
