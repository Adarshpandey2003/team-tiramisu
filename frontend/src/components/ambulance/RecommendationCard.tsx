import type { Decision, Hospital } from '../../api/types'
import { cx, fmtMinutes, fmtStrategy } from '../../lib/format'

const name = (hmap: Record<string, Hospital>, id: string) => hmap[id]?.name ?? id

/** Headline of the routing decision: where to drive, which strategy, minutes saved to groin and the needle delta. */
export function RecommendationCard({
  decision,
  hospitals,
  updating,
}: {
  decision: Decision
  hospitals: Record<string, Hospital>
  updating?: boolean
}) {
  const rec = decision.strategies.find((s) => s.key === decision.recommended)
  const target = name(hospitals, decision.recommended_hospital_id)
  const groin = Math.round(decision.minutes_saved_groin)
  const needle = Math.round(decision.minutes_saved_needle)

  const headline =
    decision.recommended === 'mothership' ? (
      <>Drive direct to {target}</>
    ) : rec && rec.thrombectomy_hospital_id !== rec.first_hospital_id ? (
      <>
        Nearest stroke unit {target}
        <span className="block text-base font-medium text-ink-soft">
          then transfer to {name(hospitals, rec.thrombectomy_hospital_id)} if needed
        </span>
      </>
    ) : (
      <>Drive to {target}</>
    )

  return (
    <div
      className={cx('rounded-card border-2 border-primary bg-primary-tint/60 p-5', updating && 'opacity-70 transition-opacity')}
      aria-busy={updating}
    >
      <div className="eyebrow text-primary">Recommended · {fmtStrategy(decision.recommended)}</div>
      <div className="mt-1.5 text-xl font-bold leading-snug text-ink">{headline}</div>
      {rec && (
        <div className="num mt-1 text-sm text-ink-soft">
          Drive {fmtMinutes(rec.drive_to_first_min)} · to groin {fmtMinutes(rec.groin_min)}
          {rec.needle_min !== null && decision.lysis_possible && <> · to needle {fmtMinutes(rec.needle_min)}</>}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <span
          className={cx(
            'num rounded-card border bg-canvas px-3 py-2 text-sm font-semibold',
            groin > 0 ? 'border-primary/40 text-primary' : 'border-line text-ink-soft',
          )}
        >
          {groin > 0
            ? `Thrombectomy ${groin} min earlier`
            : groin === 0
              ? 'Thrombectomy: same time as nearest hospital'
              : `Thrombectomy ${Math.abs(groin)} min later`}
        </span>
        {decision.lysis_possible ? (
          <span
            className={cx(
              'num rounded-card border bg-canvas px-3 py-2 text-sm font-semibold',
              needle < 0 ? 'border-warn/40 text-warn-strong' : needle > 0 ? 'border-secure/40 text-secure' : 'border-line text-ink-soft',
            )}
          >
            {needle < 0 ? `Thrombolysis +${Math.abs(needle)} min later` : needle > 0 ? `Thrombolysis ${needle} min earlier` : 'Thrombolysis: no delay'}
          </span>
        ) : (
          <span className="rounded-card border border-warn/40 bg-canvas px-3 py-2 font-mono text-sm font-semibold text-warn-strong">
            No lysis (window closed or anticoagulated)
          </span>
        )}
      </div>
      <div className="mt-2 text-xs text-ink-soft">
        Compared with the nearest-hospital rule ({name(hospitals, decision.baseline_hospital_id)}).
      </div>
    </div>
  )
}
