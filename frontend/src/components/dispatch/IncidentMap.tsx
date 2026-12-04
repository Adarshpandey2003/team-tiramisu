import { Badge } from '@astryxdesign/core/Badge'
import { Text } from '@astryxdesign/core/Text'
import { useMemo, useState } from 'react'
import type { Decision, Location } from '../../api/types'
import { useHospitalMap } from '../../hooks/useHospitals'
import { SAXONY_ANHALT_BOUNDS, boundsOf, fmtLatLng, routesFromDecision, type LatLng } from '../../lib/geo'
import { MapLegend, MapView } from '../MapView'
import { Group } from '../ui/Pane'

export interface IncidentMapProps {
  incident: (Location & { source?: 'script' | 'map' }) | null
  decision: Decision | null | undefined
  /** A map click sets or moves the incident pin (off once the case exists). */
  onPick?: (lat: number, lng: number) => void
}

/** Where the patient is: the pin from the call (or a click), hospitals, and the likely routes. */
export function IncidentMap({ incident, decision, onPick }: IncidentMapProps) {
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
          <Badge label={incident.source === 'map' ? 'Set on the map' : 'From the call'} />
        ) : (
          <Badge variant="warning" label="Not set yet" />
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
      <Text as="p" type="supporting" color="secondary">
        {incident ? (
          <>
            <Text type="supporting" weight="medium" color="primary">
              {incident.text ?? 'Pinned location'}
            </Text>{' '}
            ({fmtLatLng(incident)}){onPick ? '. Click the map to move the pin.' : '. Fixed for this case.'}
          </>
        ) : (
          'Click the map where the patient is, or play a demo call. Street search is not part of this prototype.'
        )}
      </Text>
    </Group>
  )
}
