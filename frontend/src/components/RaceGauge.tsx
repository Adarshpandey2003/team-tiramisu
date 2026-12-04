import { Badge } from '@astryxdesign/core/Badge'
import { cx } from '../lib/format'

export interface RaceGaugeProps {
  /** RACE total 0–9; null = not scored yet. */
  score: number | null | undefined
  /** Pixel diameter (default 140). */
  size?: number
  /** LVO threshold (default 5). */
  threshold?: number
  /** Show the verdict badge below. Default true. */
  showLabel?: boolean
  className?: string
}

const MAX = 9

/** Ring gauge for the RACE score 0–9 with a tick at the threshold; red from 5 (suspected large-vessel occlusion). */
export function RaceGauge({ score, size = 140, threshold = 5, showLabel = true, className }: RaceGaugeProps) {
  const known = score !== null && score !== undefined
  const value = known ? Math.max(0, Math.min(MAX, score)) : 0
  const lvo = known && value >= threshold
  const stroke = Math.max(8, Math.round(size / 12))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const color = !known ? 'var(--color-border-emphasized)' : lvo ? 'var(--color-error)' : 'var(--color-text-primary)'

  return (
    <div className={cx('inline-flex flex-col items-center gap-2', className)}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-border-emphasized)" strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(value / MAX) * c} ${c}`}
            className="transition-[stroke-dasharray] duration-300 motion-reduce:transition-none"
          />
          {/* threshold tick, drawn on top */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--color-text-secondary)"
            strokeWidth={stroke + 4}
            strokeDasharray={`2 ${c}`}
            strokeDashoffset={-(threshold / MAX) * c}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center" role="img" aria-label={known ? `RACE ${value} of 9` : 'RACE not scored yet'}>
          <span
            className={cx('leading-none font-semibold tabular-nums', lvo ? 'text-error' : known ? 'text-primary' : 'text-secondary')}
            style={{ fontSize: size * 0.32 }}
          >
            {known ? value : '–'}
          </span>
          <span className="text-secondary tabular-nums" style={{ fontSize: Math.max(11, size * 0.09) }}>
            of 9
          </span>
        </div>
      </div>
      {showLabel &&
        (lvo ? (
          <Badge variant="error" label="Suspected large-vessel occlusion" />
        ) : known ? (
          <Badge label={`Below ${threshold}: no large-vessel signs`} />
        ) : (
          <Badge label="Not scored yet" />
        ))}
    </div>
  )
}
