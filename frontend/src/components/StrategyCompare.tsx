import { useCallback, useState } from 'react'
import type { Decision, Hospital, StrategyKey, StrategyResult } from '../api/types'
import { useHospitalMap } from '../hooks/useHospitals'
import { cx, fmtMinNumber, fmtMinutes, fmtStrategy } from '../lib/format'
import { Chip } from './Chip'
import { EmptyState } from './EmptyState'
import { Eyebrow } from './Eyebrow'

export interface StrategyCompareProps {
  decision: Decision | null | undefined
  /** Hospital lookup; defaults to `useHospitalMap()`. */
  hospitals?: Record<string, Hospital>
  /** Compact = only drive/needle/groin rows, no onset rows, no "Why" list (Dispatch preliminary view). */
  compact?: boolean
  /**
   * `columns` = side-by-side table; `stacked` = one block per strategy with the full hospital route, then a
   * compact value table (340–400 px sidebars). `auto` (default) picks `stacked` when the component is
   * narrower than 520 px, `columns` otherwise.
   */
  layout?: 'auto' | 'columns' | 'stacked'
  /** Hide the big "minutes saved" headline. */
  hideSaved?: boolean
  /** Show a loading shimmer over stale data. */
  loading?: boolean
  className?: string
}

type Row = {
  label: string
  get: (s: StrategyResult) => number | null
  /** Lower is better -> highlight the best column. */
  compare?: boolean
  full?: boolean
}

const ROWS: Row[] = [
  { label: 'Drive to first hospital', get: (s) => s.drive_to_first_min },
  { label: 'Transfer drive', get: (s) => s.transfer_drive_min },
  { label: 'To needle (lysis)', get: (s) => s.needle_min, compare: true },
  { label: 'To groin (thrombectomy)', get: (s) => s.groin_min, compare: true },
  { label: 'Onset → needle', get: (s) => s.onset_to_needle_min, compare: true, full: true },
  { label: 'Onset → groin', get: (s) => s.onset_to_groin_min, compare: true, full: true },
]

const hospitalShort = (h: Hospital | undefined, id: string) => (h ? h.name : id)

/** Container width below which `layout="auto"` switches to the stacked variant. */
const STACK_BELOW_PX = 520

/** Route swatch + strategy name; the name never wraps ("DRIP-AND-" / "SHIP"). */
function StrategyName({ strategy, recommended, small }: { strategy: StrategyKey; recommended: boolean; small?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden
        className={cx(
          'inline-block shrink-0 border-t-2',
          small ? 'w-3' : 'w-5',
          strategy === 'mothership' ? 'border-mother' : 'border-dashed border-drip',
        )}
      />
      <span
        className={cx(
          'font-mono font-bold uppercase',
          small ? 'text-[10px]' : 'text-xs',
          recommended ? 'text-primary' : 'text-ink',
        )}
      >
        {fmtStrategy(strategy)}
      </span>
    </span>
  )
}

/**
 * Drip-and-ship vs Mothership for a `Decision`, recommended strategy highlighted blue,
 * big "minutes saved vs nearest-hospital rule" number and the deterministic "Why" explanation list.
 */
export function StrategyCompare({
  decision,
  hospitals,
  compact,
  layout = 'auto',
  hideSaved,
  loading,
  className,
}: StrategyCompareProps) {
  const fallbackMap = useHospitalMap()
  const hmap = hospitals ?? fallbackMap
  const [narrow, setNarrow] = useState(false)
  // Callback ref: measures synchronously on mount (no columns -> stacked flash), then follows resizes.
  const measureRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    setNarrow(el.clientWidth < STACK_BELOW_PX)
    const ro = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < STACK_BELOW_PX))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  if (!decision) {
    return (
      <EmptyState
        className={className}
        icon="⇄"
        title="No routing decision yet"
        hint="Set an incident location to compare drip-and-ship with direct transport to a thrombectomy center."
      />
    )
  }

  const order = { drip_and_ship: 0, mothership: 1 } as const
  const strategies = [...decision.strategies].sort((a, b) => order[a.key] - order[b.key])
  const rows = ROWS.filter((r) => !(compact && r.full)).filter((r) =>
    strategies.some((s) => r.get(s) !== null && r.get(s) !== undefined),
  )
  const recommendedHospital = hmap[decision.recommended_hospital_id]
  const baseline = hmap[decision.baseline_hospital_id]
  const savedGroin = Math.round(decision.minutes_saved_groin)
  const savedNeedle = Math.round(decision.minutes_saved_needle)
  const stacked = layout === 'stacked' || (layout === 'auto' && narrow)

  const routeText = (s: StrategyResult) => (
    <>
      {hospitalShort(hmap[s.first_hospital_id], s.first_hospital_id)}
      {s.thrombectomy_hospital_id !== s.first_hospital_id && (
        <> → {hospitalShort(hmap[s.thrombectomy_hospital_id], s.thrombectomy_hospital_id)}</>
      )}
    </>
  )

  const valueRows = rows.map((row, ri) => {
    const edge = ri < rows.length - 1 ? 'border-b' : ''
    const vals = strategies.map((s) => row.get(s))
    const nums = vals.filter((v): v is number => v !== null && v !== undefined)
    const best = row.compare && nums.length > 1 ? Math.min(...nums) : null
    return (
      <div key={row.label} className="contents">
        <div className={cx(edge, 'border-line py-2 pl-3 text-xs text-ink-soft', stacked ? 'pr-2' : 'pr-3')}>
          {row.label}
        </div>
        {strategies.map((s, i) => {
          const v = vals[i]
          const isBest = best !== null && v !== null && Math.round(v) === Math.round(best)
          return (
            <div
              key={s.key}
              className={cx(
                edge,
                'border-l border-line py-2 text-right whitespace-nowrap',
                stacked ? 'px-2' : 'px-3',
                s.key === decision.recommended && 'bg-primary-tint/50',
              )}
            >
              <span className={cx('num', isBest ? 'font-bold text-ink' : 'text-ink-soft')}>
                {v === null || v === undefined ? '–' : fmtMinutes(v)}
              </span>
            </div>
          )
        })}
      </div>
    )
  })

  return (
    <div
      ref={measureRef}
      className={cx('relative', loading && 'opacity-60 transition-opacity', className)}
      aria-busy={loading}
    >
      {/* headline */}
      <div className="flex flex-wrap items-center gap-2">
        {decision.lvo_suspected ? (
          <Chip tone="critical" variant="solid" dot>
            Suspected LVO
          </Chip>
        ) : (
          <Chip tone="neutral">No LVO suspected</Chip>
        )}
        {decision.lysis_possible ? (
          <Chip tone="secure">Lysis possible</Chip>
        ) : (
          <Chip tone="warn">No lysis (window / anticoagulants)</Chip>
        )}
      </div>

      {!hideSaved && (
        <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <div className="num text-4xl font-bold leading-none text-primary">
              {savedGroin > 0 ? `−${savedGroin}` : savedGroin === 0 ? '±0' : `+${Math.abs(savedGroin)}`}
              <span className="ml-1 text-lg font-semibold">min</span>
            </div>
            <div className="mt-1 max-w-xs text-xs text-ink-soft">
              {savedGroin > 0
                ? 'to thrombectomy vs. nearest-hospital rule'
                : savedGroin === 0
                  ? 'same time to thrombectomy as nearest-hospital rule'
                  : 'later to thrombectomy vs. nearest-hospital rule'}
              {baseline && <> ({baseline.name})</>}
            </div>
          </div>
          {savedNeedle !== 0 && decision.lysis_possible && (
            <div className={cx('num text-sm font-semibold', savedNeedle < 0 ? 'text-warn' : 'text-secure')}>
              Thrombolysis {savedNeedle < 0 ? `+${Math.abs(savedNeedle)} min later` : `${savedNeedle} min earlier`}
            </div>
          )}
        </div>
      )}

      {stacked ? (
        <>
          {/* stacked (narrow containers): one block per strategy with the full route, then a compact table */}
          <div className="mt-4 space-y-2">
            {strategies.map((s) => {
              const rec = s.key === decision.recommended
              return (
                <div
                  key={s.key}
                  className={cx(
                    'rounded-card border px-3 py-2.5',
                    rec ? 'border-primary/40 bg-primary-tint' : 'border-line bg-surface',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <StrategyName strategy={s.key} recommended={rec} />
                    {rec && (
                      <Chip tone="primary" variant="solid" className="ml-auto">
                        Recommended
                      </Chip>
                    )}
                  </div>
                  <div className="mt-1 text-xs wrap-break-word text-ink-soft" title={s.label}>
                    {routeText(s)}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto] overflow-hidden rounded-card border border-line text-sm">
            <div className="border-b border-line bg-surface" />
            {strategies.map((s) => {
              const rec = s.key === decision.recommended
              return (
                <div
                  key={s.key}
                  className={cx(
                    'flex items-center justify-end border-b border-l border-line px-2 py-1.5',
                    rec ? 'bg-primary-tint' : 'bg-surface',
                  )}
                >
                  <StrategyName strategy={s.key} recommended={rec} small />
                </div>
              )
            })}
            {valueRows}
          </div>
        </>
      ) : (
        /* columns: label | drip-and-ship | mothership */
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] overflow-hidden rounded-card border border-line text-sm">
          <div className="border-b border-line bg-surface p-3" />
          {strategies.map((s) => {
            const rec = s.key === decision.recommended
            return (
              <div
                key={s.key}
                className={cx('border-b border-l border-line p-3', rec ? 'bg-primary-tint' : 'bg-surface')}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <StrategyName strategy={s.key} recommended={rec} />
                  {rec && (
                    <Chip tone="primary" variant="solid">
                      Recommended
                    </Chip>
                  )}
                </div>
                <div className="mt-1 line-clamp-2 text-xs text-ink-soft" title={s.label}>
                  {routeText(s)}
                </div>
              </div>
            )
          })}
          {valueRows}
        </div>
      )}

      {recommendedHospital && (
        <div className="mt-2 text-xs text-ink-soft">
          Target: <span className="font-medium text-ink">{recommendedHospital.name}</span>
          {' · '}
          <span className="num">{fmtMinNumber(strategies.find((s) => s.key === decision.recommended)?.drive_to_first_min)} min drive</span>
        </div>
      )}

      {!compact && decision.explanation.length > 0 && (
        <div className="mt-4">
          <Eyebrow>Why</Eyebrow>
          <ul className="mt-2 space-y-1.5">
            {decision.explanation.map((line, i) => (
              <li key={i} className="flex gap-2 text-sm text-ink">
                <span aria-hidden className="num mt-0.5 text-[11px] text-primary">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 font-mono text-[10px] text-ink-muted">
            constants {decision.constants_version} · routing {decision.routing_provider}
          </div>
        </div>
      )}
    </div>
  )
}
