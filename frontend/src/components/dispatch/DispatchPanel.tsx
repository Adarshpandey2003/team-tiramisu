import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Selector } from '@astryxdesign/core/Selector'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Ambulance, CircleCheck, ExternalLink } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { createCase, dispatchCase, queryKeys } from '../../api/client'
import type { Case, ExtractResponse, Location, RoutingOptions } from '../../api/types'
import { useHospitalMap, useUnits } from '../../hooks/useHospitals'
import { fmtKm, fmtTime } from '../../lib/format'
import { Group } from '../ui/Pane'
import { unitsByDistance, upsertCase } from './caseCache'

/** Random synthetic callback number for the demo (synthetic data only, editable by the call taker). */
function syntheticCallback(): string {
  const n = Math.floor(Math.random() * 90) + 10
  return `+49 391 555 01${n}`
}

/** A handout SHOW case loaded into the call: facts the transcript would otherwise provide. */
export interface CasePreset {
  scenarioId: string
  lkw_iso: string | null
  response_min: number | null
  address_text: string | null
}

/**
 * Form state for "create case and send a unit": POST /api/cases, then POST /api/cases/{id}/dispatch.
 * If dispatch fails after the case was created, a retry only re-dispatches (no duplicate case).
 */
export function useDispatchForm({
  incident,
  extraction,
  onDispatched,
  routing,
  preset,
}: {
  incident: Location | null
  extraction: ExtractResponse | null
  onDispatched: (c: Case) => void
  /** Case routing options (helicopter, profile, mode), stored on the case and used for every re-decide. */
  routing?: RoutingOptions
  preset?: CasePreset | null
}) {
  const qc = useQueryClient()
  const units = useUnits()
  const sorted = useMemo(() => unitsByDistance(units.data, incident), [units.data, incident])
  const [unitOverride, setUnitOverride] = useState<string | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [callback, setCallback] = useState(syntheticCallback)
  const [pendingCase, setPendingCase] = useState<Case | null>(null)

  const unitId = unitOverride ?? sorted[0]?.id ?? ''
  const addressValue =
    address ?? incident?.text ?? extraction?.extraction.location_query ?? extraction?.extraction.location_text ?? preset?.address_text ?? ''

  const mutation = useMutation({
    mutationFn: async () => {
      if (!incident) throw new Error('Set the location first: it is found from the call, or search an address or click the map.')
      if (!unitId) throw new Error('No ambulance is available.')
      let c = pendingCase
      if (!c) {
        const ex = extraction?.extraction ?? null
        c = await createCase({
          location: { lat: incident.lat, lng: incident.lng, text: incident.text ?? ex?.location_text ?? null },
          address_text: addressValue.trim() || null,
          callback_number: callback.trim() || null,
          extraction: ex,
          lkw_iso: extraction?.lkw_iso ?? preset?.lkw_iso ?? null,
          anticoagulants: ex?.anticoagulants ?? null,
          age: ex?.age ?? null,
          ...routing,
          response_min: preset?.response_min ?? routing?.response_min ?? null,
        })
        setPendingCase(c)
        qc.setQueryData<Case[]>(queryKeys.cases, (old) => upsertCase(old, c!))
      }
      return dispatchCase(c.id, unitId)
    },
    onSuccess: (c) => {
      setPendingCase(null)
      qc.setQueryData(queryKeys.case(c.id), c)
      qc.setQueryData<Case[]>(queryKeys.cases, (old) => upsertCase(old, c))
      onDispatched(c)
    },
  })

  const { reset: resetMutation } = mutation
  const reset = useCallback(() => {
    setUnitOverride(null)
    setAddress(null)
    setCallback(syntheticCallback())
    setPendingCase(null)
    resetMutation()
  }, [resetMutation])

  return { units, sorted, unitId, setUnitOverride, addressValue, setAddress, callback, setCallback, pendingCase, mutation, reset, ready: !!incident && !!unitId, hasIncident: !!incident }
}

export type DispatchForm = ReturnType<typeof useDispatchForm>

/** Address and callback number for the crew. */
export function DispatchDetails({ form, locked }: { form: DispatchForm; locked: boolean }) {
  return (
    <Group label="For the crew">
      <div className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
        <TextInput label="Address" value={form.addressValue} onChange={form.setAddress} placeholder="Street and number, town" isDisabled={locked} width="100%" />
        <TextInput
          label="Callback number"
          value={form.callback}
          onChange={form.setCallback}
          inputMode="tel"
          isDisabled={locked}
          width="100%"
        />
      </div>
      <Text as="p" type="supporting" color="secondary">
        Synthetic data. The crew gets the address and the callback number; hospitals only get the shortened, encrypted
        pre-alert.
      </Text>
    </Group>
  )
}

/** The column's main action: pick the unit (nearest first) and send it. After success: what happened and what next. */
export function DispatchAction({ form, created, onNewCall }: { form: DispatchForm; created: Case | null; onNewCall: () => void }) {
  const hmap = useHospitalMap()

  if (created) {
    const target = created.target_hospital_id ?? created.decision?.recommended_hospital_id ?? null
    return (
      <div className="flex flex-col gap-3" role="status">
        <div className="flex items-start gap-2.5">
          <span className="pt-0.5 text-success">
            <Icon icon={CircleCheck} color="inherit" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <Text weight="semibold">{created.unit_id} is on the way</Text>
            <Text type="supporting" color="secondary">
              Case {created.id}, sent {fmtTime(created.timestamps.dispatched)}.
              {target ? ` Likely destination ${hmap[target]?.name ?? target}; the crew confirms on scene.` : ''}
            </Text>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button label="Start next call" variant="primary" onClick={onNewCall} />
          {created.unit_id && (
            <Button
              label="Open the ambulance view"
              href={`/ambulance/${encodeURIComponent(created.unit_id)}`}
              target="_blank"
              endContent={<Icon icon={ExternalLink} size="sm" />}
            />
          )}
        </div>
      </div>
    )
  }

  const { units, sorted, unitId, mutation, pendingCase, ready, hasIncident } = form
  const nearest = hasIncident ? sorted[0]?.id : undefined
  return (
    <div className="flex flex-col gap-3">
      {mutation.isError && (
        <Banner
          status="error"
          title={pendingCase ? `Case ${pendingCase.id} was created, but sending the ambulance failed` : 'Could not create the case'}
          description={(mutation.error as Error).message}
        />
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <Selector
            label="Ambulance"
            value={unitId || undefined}
            onChange={(v) => v && form.setUnitOverride(v)}
            options={sorted.map((u) => ({
              value: u.id,
              label: u.id,
              description: [u.name, u.km != null ? fmtKm(u.km) : null, u.id === nearest ? 'nearest' : null].filter(Boolean).join(', '),
            }))}
            isLoading={units.isPending}
            isDisabled={units.isError || !sorted.length}
            disabledMessage="Units are unavailable while the backend is offline"
            placeholder={units.isPending ? 'Loading units' : 'No units'}
            width="100%"
          />
        </div>
        <Button
          label={pendingCase ? 'Retry sending' : unitId ? `Send ${unitId}` : 'Send ambulance'}
          variant="primary"
          size="lg"
          icon={<Icon icon={Ambulance} size="sm" />}
          isLoading={mutation.isPending}
          isDisabled={!ready}
          tooltip={!hasIncident ? 'Set the location first' : undefined}
          onClick={() => mutation.mutate()}
        />
      </div>
      {!hasIncident && (
        <Text type="supporting" color="secondary">
          Set the location first: it is found from the address in the call, or search or click the map.
        </Text>
      )}
    </div>
  )
}
