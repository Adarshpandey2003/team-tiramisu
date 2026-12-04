import { Badge } from '@astryxdesign/core/Badge'
import { Text } from '@astryxdesign/core/Text'
import { useMemo, useState, type ReactNode } from 'react'
import type { Decision, Location } from '../../api/types'
import { useHospitalMap } from '../../hooks/useHospitals'
import { SAXONY_ANHALT_BOUNDS, boundsOf, fmtLatLng, routesFromDecision, type LatLng } from '../../lib/geo'
import { MapLegend, MapView } from '../MapView'
import { Group } from '../ui/Pane'
import type { IncidentSource } from './incidentLocation'

const SOURCE_LABEL: Record<IncidentSource, string> = {
  script: 'From the demo call',
  geocode: 'Found from the call',
  pick: 'Match picked',
  search: 'Address searched',
  map: 'Set on the map',
}

export interface IncidentMapProps {
  incident: (Location & { source?: IncidentSource }) | null
  decision: Decision | null | undefined
  /** A map click sets or moves the incident pin (off once the case exists). */
  onPick?: (lat: number, lng: number) => void
  /** Replaces the default line under the map (Dispatch: address search and other matches). */
  footer?: ReactNode
  /** Badge while there is no pin (e.g. "Locating"). */
  emptyLabel?: string
}

/** Where the patient is: the pin from the call (or a click), hospitals, and the likely routes. */
export function IncidentMap({ incident, decision, onPick, footer, emptyLabel }: IncidentMapProps) {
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
    <Group
      label="Location"
      aside={
        incident ? (
          <Badge label={SOURCE_LABEL[incident.source ?? 'map']} />
        ) : (
          <Badge variant="warning" label={emptyLabel ?? 'Not set yet'} />
        )
      }
    >
      <div className="relative h-64 overflow-hidden rounded-lg border border-border xl:h-72">
        <MapView
          label="Incident location and stroke hospitals"
          incident={pos}
          incidentLabel={incident?.text ?? 'Incident'}
          routes={routes}
          highlightHospitalIds={decision ? [decision.recommended_hospital_id] : []}
          onClick={onPick}
          fitBounds={fit}
        />
      </div>
      <MapLegend inline incident={!!incident} routes={routes.length > 0} />
      {footer ?? (
      <Text as="p" type="supporting" color="secondary">
        {incident ? (
          <>
            <Text type="supporting" weight="medium" color="primary">
              {incident.text ?? 'Pinned location'}
            </Text>{' '}
            ({fmtLatLng(incident)}){onPick ? '. Click the map to move the pin.' : '. Fixed for this case.'}
          </>
        ) : (
          'Click the map where the patient is, or play a demo call.'
        )}
      </Text>
      )}
    </Group>
  )
}
