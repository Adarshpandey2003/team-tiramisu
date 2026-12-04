import { useState, type FormEvent } from 'react'
import { ApiError } from '../../api/client'
import type { GeoPrecision } from '../../api/types'
import { cx } from '../../lib/format'
import { fmtLatLng } from '../../lib/geo'
import { Button } from '../Button'
import { Chip, type ChipTone } from '../Chip'
import { PRECISION_LABEL, inRegion, isSameCandidate } from './incidentLocation'
import type { IncidentLocation } from './useIncidentLocation'

const PRECISION_TONE: Record<GeoPrecision, ChipTone> = { exact: 'secure', street: 'primary', town: 'warn' }

function PrecisionChip({ precision }: { precision: GeoPrecision }) {
  return (
    <Chip
      tone={PRECISION_TONE[precision]}
      title={precision === 'town' ? 'Only the town was found: confirm the street with the caller' : 'Geocoder precision'}
    >
      {PRECISION_LABEL[precision]}
    </Chip>
  )
}

function geoErrorText(err: Error): string {
  if (err instanceof ApiError && (err.status === 0 || err.status === 404 || err.status >= 502)) {
    return 'Address search offline, click the map to set the location.'
  }
  return `Address search failed (${err.message}), click the map to set the location.`
}

export interface LocationPanelProps {
  loc: IncidentLocation
  /** Case exists: show the pinned address read-only. */
  fixed?: boolean
  className?: string
}

/** Footer of the incident map: corrected address, chosen candidate + precision, alternatives, search, auto/manual. */
export function LocationPanel({ loc, fixed, className }: LocationPanelProps) {
  const { incident, manual, corrected, heard, geo } = loc
  const [draft, setDraft] = useState<string | null>(null)
  const draftValue = draft ?? corrected ?? heard ?? ''

  if (fixed) {
    return (
      <p className={cx('border-t border-line px-4 py-2 text-xs text-ink-soft', className)}>
        {incident?.text && <span className="font-medium text-ink">{incident.text} · </span>}
        Location is fixed for the created case.
      </p>
    )
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    loc.search(draftValue)
  }
  const alternatives = geo.candidates.filter((c) => !isSameCandidate(c, incident))

  return (
    <div className={cx('space-y-2 border-t border-line px-4 py-3 text-xs text-ink-soft', className)}>
      {/* what the caller said */}
      {(corrected || heard) && (
        <div className="min-w-0">
          <span className="eyebrow mr-2 text-ink-muted">Address</span>
          <span className="text-sm font-medium text-ink">{corrected ?? heard}</span>
          {corrected && heard && corrected !== heard && (
            <span className="text-ink-muted"> · heard: „{heard}“</span>
          )}
        </div>
      )}

      {/* current pin (manual implies a pin) */}
      {!incident ? (
        !geo.empty &&
        !geo.error && (
          <p aria-live="polite">
            {geo.loading
              ? 'Locating the address from the call…'
              : 'No location yet: it is geocoded from the call, or search an address / click the map.'}
          </p>
        )
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="eyebrow mr-0.5 text-ink-muted">Pin</span>
          <span className="min-w-0 font-medium text-ink">{incident.text ?? 'Pinned location'}</span>
          <span className="num text-ink-muted">{fmtLatLng(incident)}</span>
          {incident.precision && <PrecisionChip precision={incident.precision} />}
          {!inRegion(incident) && <Chip tone="critical">outside Saxony-Anhalt</Chip>}
          <span className="ml-auto flex items-center gap-1.5">
            {manual ? (
              <>
                <Chip tone="warn" title="Set by the call taker: the call no longer moves the pin">
                  manual
                </Chip>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2"
                  disabled={!loc.hasAuto}
                  title={loc.hasAuto ? 'Let the address from the call place the pin again' : 'No address from the call yet'}
                  onClick={() => {
                    setDraft(null)
                    loc.enableAuto()
                  }}
                >
                  Re-enable auto
                </Button>
              </>
            ) : (
              <Chip tone="neutral" title="The pin follows the address in the call until you set it yourself">
                auto
              </Chip>
            )}
          </span>
        </div>
      )}

      {/* status of the current lookup */}
      {geo.loading && incident && (
        <p className="text-ink-muted" aria-live="polite">
          Searching „{geo.query}“…
        </p>
      )}
      {geo.empty && (
        <p className="text-warn-strong" aria-live="polite">
          No match for „{geo.query}“. Click the map or correct the address below.
        </p>
      )}
      {geo.error && (
        <p role="alert" className="text-critical">
          {geoErrorText(geo.error)}
        </p>
      )}

      {/* other candidates */}
      {alternatives.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="eyebrow mr-0.5 text-ink-muted">Other matches</span>
          {alternatives.map((c) => (
            <button
              key={`${c.lat},${c.lng},${c.label}`}
              type="button"
              onClick={() => loc.pickCandidate(c)}
              title={`${c.label} · ${PRECISION_LABEL[c.precision]} · ${c.source}`}
              className="max-w-full rounded-full focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Chip tone="neutral" className="max-w-[260px] cursor-pointer hover:border-line-strong hover:text-ink">
                <span className="truncate">{c.label}</span>
                {c.precision === 'town' && <span className="text-warn-strong">· town</span>}
              </Chip>
            </button>
          ))}
        </div>
      )}

      {/* typed correction */}
      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="tib-geo-search" className="sr-only">
          Search address
        </label>
        <input
          id="tib-geo-search"
          value={draftValue}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Correct the address, e.g. Breiter Weg 5, Magdeburg"
          autoComplete="off"
          className="h-8 min-w-0 flex-1 rounded-card border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-primary"
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          loading={geo.kind === 'search' && geo.loading}
          disabled={draftValue.trim().length < 3}
        >
          Search
        </Button>
      </form>
      {incident && <p className="text-[11px] text-ink-muted">Click the map to move the pin by hand.</p>}
    </div>
  )
}
