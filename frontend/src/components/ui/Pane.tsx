import { EmptyState } from '@astryxdesign/core/EmptyState'
import { Text } from '@astryxdesign/core/Text'
import { useId, type ComponentType, type ReactNode } from 'react'
import { useColorMode } from '../../hooks/useColorMode'
import { cx } from '../../lib/format'

/**
 * One column of a workspace: a titled region with its own scrolling body and an optional pinned footer
 * for the column's main action. Columns are separated by the page grid's dividers, never boxed in cards.
 */
export function Pane({
  title,
  actions,
  footer,
  children,
  className,
  bodyClassName,
  flush = false,
}: {
  title: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  /** The child fills the body edge to edge and handles its own scrolling. */
  flush?: boolean
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={cx('flex min-h-0 min-w-0 flex-col bg-surface', className)}>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 pt-3 pb-2">
        <Text as="h2" id={id} type="large" weight="semibold">
          {title}
        </Text>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className={cx(flush ? 'flex min-h-0 flex-1 flex-col' : 'min-h-0 flex-1 overflow-y-auto px-5 pb-5', bodyClassName)}>
        {children}
      </div>
      {footer && <div className="sticky bottom-0 z-10 border-t border-border bg-surface px-5 py-3">{footer}</div>}
    </section>
  )
}

/** A major part of a pane, under a divider with its own heading. */
export function PaneSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="-mx-5 flex flex-col gap-4 border-t border-border px-5 pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Text as="h3" id={id} type="large" weight="semibold">
          {title}
        </Text>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** A labelled group inside a pane. */
export function Group({ label, aside, children, className }: { label: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-2', className)}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <Text as="h3" type="label" color="secondary">
          {label}
        </Text>
        {aside}
      </div>
      {children}
    </div>
  )
}

type HairlineFigure = ComponentType<{ theme?: 'light' | 'dark'; intensity?: number; play?: boolean; className?: string }>

/** Empty or waiting state drawn with a Hairline line figure (decorative; the title carries the meaning). */
export function FigureState({
  figure: Figure,
  title,
  description,
  actions,
  play = false,
  onMuted = false,
}: {
  figure: HairlineFigure
  title: string
  description?: string
  actions?: ReactNode
  /** Animate only while something is really happening (listening, connecting). */
  play?: boolean
  /** The figure sits on a muted panel instead of the surface. */
  onMuted?: boolean
}) {
  const { resolved } = useColorMode()
  return (
    <EmptyState
      isCompact
      title={title}
      description={description}
      actions={actions}
      icon={
        <span className={cx('tib-figure block w-36', !onMuted && 'tib-figure-surface')}>
          <Figure theme={resolved} intensity={0.5} play={play} className="w-full" />
        </span>
      }
    />
  )
}
