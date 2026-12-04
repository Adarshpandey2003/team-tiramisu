import { cx } from '../lib/format'
import { Chip } from './Chip'

export interface RaceGaugeProps {
  /** RACE total 0–9; null = not yet assessed. */
  score: number | null | undefined
  /** Pixel diameter (default 140). */
  size?: number
  /** LVO threshold (default 5). */
  threshold?: number
  /** Show the "Suspected LVO" / "No LVO signs" chip below. Default true. */
  showLabel?: boolean
  className?: string
}

const MAX = 9

/** Ring gauge for the RACE score 0–9; red at ≥ 5 (suspected large-vessel occlusion). */
export function RaceGauge({ score, size = 140, threshold = 5, showLabel = true, className }: RaceGaugeProps) {
  const known = score !== null && score !== undefined
  const value = known ? Math.max(0, Math.min(MAX, score)) : 0
  const lvo = known && value >= threshold
  const stroke = Math.max(8, Math.round(size / 12))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const color = !known ? 'var(--color-line)' : lvo ? 'var(--color-critical)' : 'var(--color-primary)'

  return (
    <div className={cx('inline-flex flex-col items-center gap-2', className)}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line)" strokeWidth={stroke} />
          {/* threshold tick */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--color-ink-muted)"
            strokeWidth={stroke}
            strokeDasharray={`1.5 ${c}`}
            strokeDashoffset={-(threshold / MAX) * c}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(value / MAX) * c} ${c}`}
            style={{ transition: 'stroke-dasharray 300ms ease' }}
          />
        </svg>
        <div
          className="absolute inset-0 flex flex-col items-center justify-center"
          role="img"
          aria-label={known ? `RACE ${value} of 9` : 'RACE not assessed'}
        >
          <span
            className={cx('num font-bold leading-none', lvo ? 'text-critical' : known ? 'text-ink' : 'text-ink-muted')}
            style={{ fontSize: size * 0.32 }}
          >
            {known ? value : '–'}
          </span>
          <span className="num text-ink-muted" style={{ fontSize: Math.max(10, size * 0.09) }}>
            / 9 RACE
          </span>
        </div>
      </div>
      {showLabel &&
        (lvo ? (
          <Chip tone="critical" variant="solid" dot>
            Suspected LVO · RACE ≥ {threshold}
          </Chip>
        ) : known ? (
          <Chip tone="neutral">No LVO signs · RACE &lt; {threshold}</Chip>
        ) : (
          <Chip tone="neutral">RACE not assessed</Chip>
        ))}
    </div>
  )
}
