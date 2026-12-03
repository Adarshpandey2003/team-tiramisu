import type { ReactNode } from 'react'
import { cx } from '../lib/format'

export interface EyebrowProps {
  /** Section number, rendered zero-padded: 2 -> "· 02 ·". Omit for "· LABEL". */
  index?: number | string
  children: ReactNode
  className?: string
}

/** Mono uppercase section label: `· 02 · ROUTING DECISION`. */
export function Eyebrow({ index, children, className }: EyebrowProps) {
  const idx = typeof index === 'number' ? String(index).padStart(2, '0') : index
  return (
    <div className={cx('eyebrow flex items-center gap-1.5', className)}>
      <span aria-hidden className="text-ink-muted">
        ·
      </span>
      {idx !== undefined && (
        <>
          <span className="num text-ink-muted">{idx}</span>
          <span aria-hidden className="text-ink-muted">
            ·
          </span>
        </>
      )}
      <span>{children}</span>
    </div>
  )
}
