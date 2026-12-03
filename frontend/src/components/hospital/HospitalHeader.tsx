import { useNavigate } from 'react-router-dom'
import type { Hospital } from '../../api/types'
import { Chip } from '../Chip'

export interface HospitalHeaderProps {
  hospitalId: string
  hospital: Hospital | undefined
  hospitals: Hospital[] | undefined
}

/** Page title with capability chips and a switcher (demo: open the target and a second hospital side by side). */
export function HospitalHeader({ hospitalId, hospital, hospitals }: HospitalHeaderProps) {
  const navigate = useNavigate()
  const sorted = hospitals ? [...hospitals].sort((a, b) => a.name.localeCompare(b.name, 'de')) : []
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-xl font-semibold text-ink">{hospital?.name ?? hospitalId}</h1>
          <Chip tone="neutral">{hospitalId}</Chip>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          {hospital && <span>{hospital.city}</span>}
          {hospital?.thrombectomy && <Chip tone="primary">Thrombectomy center</Chip>}
          {hospital?.stroke_unit && <Chip tone="neutral">Stroke unit</Chip>}
          {hospital && !hospital.verified && (
            <Chip tone="warn" title={hospital.source ?? undefined}>
              Capabilities unverified
            </Chip>
          )}
        </div>
      </div>
      {sorted.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-ink-soft">
          <span className="eyebrow">View as</span>
          <select
            value={hospitalId}
            onChange={(e) => navigate(`/hospital/${encodeURIComponent(e.target.value)}`)}
            className="h-8 max-w-64 rounded-card border border-line bg-canvas px-2 font-mono text-xs text-ink focus:border-primary focus:outline-none"
          >
            {!hospital && <option value={hospitalId}>{hospitalId}</option>}
            {sorted.map((h) => (
              <option key={h.id} value={h.id}>
                {h.id} · {h.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </header>
  )
}
