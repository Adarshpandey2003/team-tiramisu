import type { Decision, Hospital } from '../../api/types'
import { Button } from '../Button'
import { cx } from '../../lib/format'
import type { GridSummary } from './gridStyle'

const card = 'pointer-events-auto rounded-card border border-line bg-canvas/95 shadow-sm backdrop-blur-sm'

export interface GridHeaderProps {
  race: number
  summary: GridSummary | null
  hospitals: Hospital[]
  loading: boolean
  fetching: boolean
  error: string | null
  onRetry: () => void
}

/** Top-left map card: what the grid shows, how much of the state favours going direct, and grid status. */
export function GridHeader({ race, summary, hospitals, loading, fetching, error, onRetry }: GridHeaderProps) {
  const tc = hospitals.filter((h) => h.thrombectomy).length
  const su = hospitals.filter((h) => h.stroke_unit && !h.thrombectomy).length
  return (
    <div className={cx(card, 'max-w-md px-4 py-3')}>
      <div className="eyebrow text-ink-muted">Saxony-Anhalt · catchment grid</div>
      <div className="mt-0.5 font-mono text-sm font-semibold text-ink">
        Best prehospital route at RACE <span className="num">{race}</span>
      </div>
      {error ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-critical">
          <span>Heatmap unavailable: {error}</span>
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : loading ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-ink-soft">
          <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          Computing grid…
        </div>
      ) : summary ? (
        <div className={cx('mt-2 text-xs text-ink-soft transition-opacity', fetching && 'opacity-50')}>
          <span className="num font-semibold text-primary">{Math.round(summary.mothershipShare * 100)}%</span> of{' '}
          <span className="num">{summary.total.toLocaleString('en')}</span> cells: go direct
          {summary.medianSaved !== null && (
            <>
              {' '}
              (median <span className="num font-semibold text-ink">−{Math.round(summary.medianSaved)} min</span>, up to{' '}
              <span className="num">−{Math.round(summary.maxSaved ?? 0)}</span>)
            </>
          )}
        </div>
      ) : (
        <div className="mt-2 text-xs text-ink-soft">No grid cells returned.</div>
      )}
      {hospitals.length > 0 && (
        <div className="mt-2 flex gap-3 border-t border-line pt-2 font-mono text-[11px] text-ink-soft">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-2.5 rounded-xs bg-primary" />
            Thrombectomy ({tc})
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-2.5 rounded-full border-2 border-ink bg-white" />
            Stroke unit ({su})
          </span>
        </div>
      )}
    </div>
  )
}

export interface SavedBannerProps {
  decision: Decision | undefined
  hospitals: Record<string, Hospital>
  loading: boolean
  error: string | null
}

/** Top-right map card: the big "−XX min to thrombectomy vs nearest-hospital rule" for the clicked point. */
export function SavedBanner({ decision, hospitals, loading, error }: SavedBannerProps) {
  if (error) {
    return (
      <div className={cx(card, 'max-w-xs border-critical/40 px-4 py-3 text-xs text-critical')}>
        Routing failed: {error}
      </div>
    )
  }
  if (!decision) {
    return loading ? (
      <div className={cx(card, 'flex items-center gap-2 px-4 py-3 text-xs text-ink-soft')}>
        <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        Routing…
      </div>
    ) : null
  }
  const saved = Math.round(decision.minutes_saved_groin)
  const target = hospitals[decision.recommended_hospital_id]
  const baseline = hospitals[decision.baseline_hospital_id]
  const mother = decision.recommended === 'mothership'
  return (
    <div className={cx(card, 'w-72 px-4 py-3 transition-opacity', loading && 'opacity-60')} aria-live="polite">
      <div className="eyebrow text-ink-muted">{mother ? 'Go direct' : 'Nearest stroke unit first'}</div>
      <div className={cx('num mt-1 text-5xl font-bold leading-none', saved > 0 ? 'text-primary' : 'text-ink')}>
        {saved > 0 ? `−${saved}` : saved === 0 ? '±0' : `+${Math.abs(saved)}`}
        <span className="ml-1 text-xl font-semibold">min</span>
      </div>
      <div className="mt-1.5 text-xs leading-snug text-ink-soft">
        to thrombectomy vs. nearest-hospital rule
        {baseline && <> ({baseline.name})</>}
      </div>
      {target && (
        <div className="mt-2 border-t border-line pt-2 text-xs text-ink">
          Recommended: <span className="font-semibold">{target.name}</span>
        </div>
      )}
    </div>
  )
}
