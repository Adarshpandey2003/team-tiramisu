// Under the incident map: the address from the call (LLM-corrected + as heard), the pinned geocoder match with its
// precision, other matches, a typed correction, and auto/manual. Ported from the v1 frontend to Astryx components.

import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useState } from 'react'
import { ApiError } from '../../api/client'
import type { GeoPrecision } from '../../api/types'
import { fmtLatLng } from '../../lib/geo'
import { PRECISION_LABEL, inRegion, isSameCandidate } from './incidentLocation'
import type { IncidentLocation } from './useIncidentLocation'

const PRECISION_VARIANT: Record<GeoPrecision, 'success' | 'info' | 'warning'> = { exact: 'success', street: 'info', town: 'warning' }

function geoErrorText(err: Error): string {
  if (err instanceof ApiError && (err.status === 0 || err.status === 404 || err.status >= 502)) {
    return 'Address search is offline. Click the map to set the location.'
  }
  return `Address search failed (${err.message}). Click the map to set the location.`
}

export interface LocationPanelProps {
  loc: IncidentLocation
  /** The case exists: show the pinned address read-only. */
  fixed?: boolean
}

export function LocationPanel({ loc, fixed }: LocationPanelProps) {
  const { incident, manual, corrected, heard, geo } = loc
  const [draft, setDraft] = useState<string | null>(null)
  const draftValue = draft ?? corrected ?? heard ?? ''

  if (fixed) {
    return (
      <Text as="p" type="supporting" color="secondary">
        {incident?.text ? (
          <>
            <Text type="supporting" weight="medium" color="primary">
              {incident.text}
            </Text>{' '}
          </>
        ) : null}
        {incident ? `(${fmtLatLng(incident)}). ` : ''}Fixed for this case.
      </Text>
    )
  }

  const alternatives = geo.candidates.filter((c) => !isSameCandidate(c, incident))
  const submit = () => {
    if (draftValue.trim().length >= 3) loc.search(draftValue)
  }

  return (
    <div className="flex flex-col gap-3">
      {(corrected || heard) && (
        <Text as="p" type="supporting" color="secondary">
          Address from the call:{' '}
          <Text type="supporting" weight="medium" color="primary">
            {corrected ?? heard}
          </Text>
          {corrected && heard && corrected !== heard ? ` (heard: “${heard}”)` : ''}
        </Text>
      )}

      {incident ? (
        <div className="flex flex-wrap items-center gap-2">
          <Text type="supporting" weight="medium">
            {incident.text ?? 'Pinned location'}
          </Text>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {fmtLatLng(incident)}
          </Text>
          {incident.precision && <Badge variant={PRECISION_VARIANT[incident.precision]} label={PRECISION_LABEL[incident.precision]} />}
          {!inRegion(incident) && <Badge variant="error" label="Outside Saxony-Anhalt" />}
          {manual ? (
            <>
              <Badge variant="warning" label="Set by hand" />
              <Button
                size="sm"
                variant="ghost"
                label="Follow the call again"
                isDisabled={!loc.hasAuto}
                tooltip={loc.hasAuto ? 'Let the address from the call place the pin again' : 'No address from the call yet'}
                onClick={() => {
                  setDraft(null)
                  loc.enableAuto()
                }}
              />
            </>
          ) : (
            <Badge label="Follows the call" />
          )}
        </div>
      ) : (
        !geo.empty &&
        !geo.error && (
          <Text as="p" type="supporting" color="secondary" aria-live="polite">
            {geo.loading
              ? 'Locating the address from the call…'
              : 'No location yet. It is found from the address in the call, or search below or click the map.'}
          </Text>
        )
      )}

      {geo.loading && incident && (
        <Text as="p" type="supporting" color="secondary" aria-live="polite">
          Searching “{geo.query}”…
        </Text>
      )}
      {geo.empty && (
        <Banner status="warning" title={`No match for “${geo.query}”`} description="Click the map or correct the address below." />
      )}
      {geo.error && <Banner status="error" title="Address not found" description={geoErrorText(geo.error)} />}

      {alternatives.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Text type="supporting" color="secondary">
            Other matches
          </Text>
          {alternatives.map((c) => (
            <Button
              key={`${c.lat},${c.lng},${c.label}`}
              size="sm"
              variant="secondary"
              label={c.precision === 'town' ? `${c.label} (town)` : c.label}
              tooltip={`${PRECISION_LABEL[c.precision]}, ${c.source}, score ${c.score.toFixed(2)}`}
              onClick={() => loc.pickCandidate(c)}
            />
          ))}
        </div>
      )}

      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextInput
            label="Correct the address"
            isLabelHidden
            value={draftValue}
            onChange={setDraft}
            onEnter={submit}
            placeholder="e.g. Breiter Weg 5, Magdeburg"
            width="100%"
          />
        </div>
        <Button
          label="Search"
          isLoading={geo.kind === 'search' && geo.loading}
          isDisabled={draftValue.trim().length < 3}
          onClick={submit}
        />
      </div>
      <Text as="p" type="supporting" color="secondary">
        {incident ? 'Click the map to move the pin by hand.' : 'Or click the map where the patient is.'}
      </Text>
    </div>
  )
}
