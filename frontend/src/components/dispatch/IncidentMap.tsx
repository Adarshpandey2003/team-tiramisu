import { useMemo, useState, type ReactNode } from 'react'
import type { Decision, Location } from '../../api/types'
import { useHospitalMap } from '../../hooks/useHospitals'
import { cx } from '../../lib/format'
import { SAXONY_ANHALT_BOUNDS, boundsOf, fmtLatLng, routesFromDecision, type LatLng } from '../../lib/geo'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { MapLegend, MapView } from '../MapView'
import type { IncidentSource } from './incidentLocation'
import { PanelHeader } from './PanelHeader'

const SOURCE_LABEL: Record<IncidentSource, string> = {
  script: 'From call script',
  geocode: 'Geocoded from call',
  pick: 'Match picked',
  search: 'Address searched',
  map: 'Pin set on map',
}

export interface IncidentMapProps {
  incident: (Location & { source?: IncidentSource }) | null
  decision: Decision | null | undefined
  /** Map click sets / moves the incident pin (disabled once the case exists). */
  onPick?: (lat: number, lng: number) => void
  /** Replaces the default one-line hint under the map (Dispatch: address search / candidates). */
  footer?: ReactNode
  /** Header chip while there is no pin (e.g. "Locating…"). */
  emptyLabel?: string
  index?: number
  className?: string
}

/** Saxony-Anhalt map: incident pin (geocoded from the call, replay script or a click), hospitals, preliminary routes. */
export function IncidentMap({ incident, decision, onPick, footer, emptyLabel, index = 4, className }: IncidentMapProps) {
  const hmap = useHospitalMap()
  const pos = useMemo<LatLng | null>(() => (incident ? [incident.lat, incident.lng] : null), [incident])
  const routes = useMemo(() => routesFromDecision(decision, hmap, pos), [decision, hmap, pos])

  // After a pin existed, clearing it (new call) zooms back out to the whole state.
  const [pinnedOnce, setPinnedOnce] = useState(false)
  if (pos && !pinnedOnce) setPinnedOnce(true)

  const fit = useMemo(() => {
    if (!pos) return pinnedOnce ? SAXONY_ANHALT_BOUNDS : null
    const pts: LatLng[] = [pos]
    for (const s of decision?.strategies ?? []) {
      for (const id of [s.first_hospital_id, s.thrombectomy_hospital_id]) {
        const h = hmap[id]
        if (h) pts.push([h.lat, h.lng])
      }
    }
    return boundsOf(pts, pts.length > 1 ? 0.05 : 0.25)
  }, [pos, decision, hmap, pinnedOnce])

  return (
    <Card padding="none" className={cx('overflow-hidden', className)}>
      <PanelHeader
        index={index}
        eyebrow="Saxony-Anhalt"
        actions={
          incident ? (
            <Chip tone="critical" dot title={fmtLatLng(incident)}>
              {SOURCE_LABEL[incident.source ?? 'map']}
            </Chip>
          ) : (
            <Chip tone="warn">{emptyLabel ?? 'No location'}</Chip>
          )
        }
      />
      <div className="relative h-80">
        <MapView
          className="rounded-none border-0"
          incident={pos}
          incidentLabel={incident?.text ?? 'Incident'}
          routes={routes}
          highlightHospitalIds={decision ? [decision.recommended_hospital_id] : []}
          onClick={onPick}
          fitBounds={fit}
        />
        <MapLegend />
      </div>
      {footer ?? (
        <p className="border-t border-line px-4 py-2 text-xs text-ink-soft">
          {onPick ? (
            incident ? (
              <>
                <span className="font-medium text-ink">{incident.text ?? 'Pinned location'}</span>
                <span className="num text-ink-muted"> · {fmtLatLng(incident)}</span> · click to move the pin
              </>
            ) : (
              'Click the map to set the incident location.'
            )
          ) : (
            'Location is fixed for the created case.'
          )}
        </p>
      )}
    </Card>
  )
}
