import type { Scenario } from '../../api/client'
import { useScenarios } from '../../hooks/useHospitals'
import { cx, fmtMinutes } from '../../lib/format'
import { errorText } from './errorText'

export interface ScenarioListProps {
  activeId: string | null
  onSelect: (s: Scenario) => void
}

/** Demo presets from GET /api/region/scenarios. Clicking one sets RACE/LKW/anticoagulants and the incident point. */
export function ScenarioList({ activeId, onSelect }: ScenarioListProps) {
  const { data, isPending, isError, error, refetch } = useScenarios()

  if (isPending) {
    return (
      <div className="space-y-2" aria-busy>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-11 animate-pulse rounded-card bg-surface" />
        ))}
      </div>
    )
  }
  if (isError) {
    return (
      <div className="rounded-card border border-dashed border-line p-3 text-xs text-ink-soft">
        Presets unavailable: {errorText(error)}.{' '}
        <button type="button" className="font-semibold text-primary hover:underline" onClick={() => refetch()}>
          Retry
        </button>
      </div>
    )
  }
  if (!data.length) {
    return <p className="text-xs text-ink-soft">No presets configured. Click anywhere on the map instead.</p>
  }

  return (
    <ul className="space-y-2">
      {data.map((s) => {
        const active = s.id === activeId
        return (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onSelect(s)}
              aria-pressed={active}
              className={cx(
                'w-full rounded-card border px-3 py-2.5 text-left transition-colors',
                active ? 'border-primary bg-primary-tint' : 'border-line bg-canvas hover:border-line-strong hover:bg-surface',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={cx('truncate font-mono text-[13px] font-semibold', active ? 'text-primary' : 'text-ink')}>
                  {s.name}
                </span>
                {active && <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />}
              </span>
              <span className="num mt-0.5 block text-[11px] text-ink-soft">
                RACE {s.race} · LKW {fmtMinutes(s.lkw_minutes_ago)}
                {s.anticoagulants ? ' · anticoagulated' : ''}
              </span>
              {active && <span className="mt-1.5 block text-xs leading-snug text-ink-soft">{s.description}</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
