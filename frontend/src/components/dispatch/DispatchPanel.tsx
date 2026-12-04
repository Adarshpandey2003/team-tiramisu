import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { createCase, dispatchCase, queryKeys } from '../../api/client'
import type { Case, ExtractResponse, Location } from '../../api/types'
import { useHospitalMap, useUnits } from '../../hooks/useHospitals'
import { cx, fmtKm, fmtTime } from '../../lib/format'
import { Button } from '../Button'
import { Card } from '../Card'
import { Chip } from '../Chip'
import { unitsByDistance, upsertCase } from './caseCache'

/** Random synthetic callback number for the demo (synthetic data only, editable by the call taker). */
function syntheticCallback(): string {
  const n = Math.floor(Math.random() * 90) + 10
  return `+49 391 555 01${n}`
}

export interface DispatchPanelProps {
  incident: Location | null
  extraction: ExtractResponse | null
  /** Case already created for this call (after success). */
  created: Case | null
  onDispatched: (c: Case) => void
  onNewCall: () => void
  index?: number
  className?: string
}

/**
 * Assign a rescue unit and create the case. POST /api/cases, then POST /api/cases/{id}/dispatch.
 * If dispatch fails after the case was created, a retry only re-dispatches (no duplicate case).
 */
export function DispatchPanel({ incident, extraction, created, onDispatched, onNewCall, index = 6, className }: DispatchPanelProps) {
  const qc = useQueryClient()
  const units = useUnits()
  const hmap = useHospitalMap()
  const sorted = useMemo(() => unitsByDistance(units.data, incident), [units.data, incident])

  const [unitOverride, setUnitOverride] = useState<string | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [callback, setCallback] = useState(syntheticCallback)
  const [pendingCase, setPendingCase] = useState<Case | null>(null)

  const unitId = unitOverride ?? sorted[0]?.id ?? ''
  const addressValue = address ?? incident?.text ?? extraction?.extraction.location_text ?? ''

  const mutation = useMutation({
    mutationFn: async () => {
      if (!incident) throw new Error('Set the incident location first (address from the call, search or click on the map).')
      if (!unitId) throw new Error('No rescue unit available.')
      let c = pendingCase
      if (!c) {
        const ex = extraction?.extraction ?? null
        c = await createCase({
          location: { lat: incident.lat, lng: incident.lng, text: incident.text ?? ex?.location_text ?? null },
          address_text: addressValue.trim() || null,
          callback_number: callback.trim() || null,
          extraction: ex,
          lkw_iso: extraction?.lkw_iso ?? null,
          anticoagulants: ex?.anticoagulants ?? null,
          age: ex?.age ?? null,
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

  if (created) {
    const target = created.target_hospital_id ?? created.decision?.recommended_hospital_id ?? null
    return (
      <Card index={index} eyebrow="Dispatched" tone="secure" className={className}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="secure" variant="solid">
              {created.id}
            </Chip>
            <span className="font-mono text-sm text-ink">→ {created.unit_id}</span>
            <span className="num text-xs text-ink-soft">{fmtTime(created.timestamps.dispatched)}</span>
          </div>
          {target && (
            <p className="text-sm text-ink-soft">
              Preliminary target: <span className="font-medium text-ink">{hmap[target]?.name ?? target}</span>. The crew
              confirms with RACE on scene.
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {created.unit_id && (
              <Link
                to={`/ambulance/${encodeURIComponent(created.unit_id)}`}
                target="_blank"
                rel="noopener"
                className="inline-flex h-8 items-center rounded-card border border-line bg-canvas px-3 font-mono text-xs font-semibold text-ink hover:bg-surface"
              >
                Open ambulance view ↗
              </Link>
            )}
            <Button size="sm" variant="secondary" onClick={onNewCall}>
              New call
            </Button>
          </div>
        </div>
      </Card>
    )
  }

  const ready = !!incident && !!unitId
  return (
    <Card index={index} eyebrow="Assign rescue unit" className={className}>
      <div className="space-y-3">
        <div>
          <label htmlFor="tib-unit" className="eyebrow mb-1 block text-ink-muted">
            Unit {incident && sorted[0] && !unitOverride ? '(nearest by straight distance)' : ''}
          </label>
          <select
            id="tib-unit"
            value={unitId}
            onChange={(e) => setUnitOverride(e.target.value)}
            disabled={units.isPending || units.isError || !sorted.length}
            className="h-10 w-full rounded-card border border-line bg-canvas px-3 font-mono text-sm text-ink disabled:opacity-60"
          >
            {units.isPending && <option value="">Loading units…</option>}
            {units.isError && <option value="">Units unavailable (backend offline)</option>}
            {sorted.map((u) => (
              <option key={u.id} value={u.id} title={u.name}>
                {u.id}
                {u.km != null ? ` · ${fmtKm(u.km)}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
          <div>
            <label htmlFor="tib-address" className="eyebrow mb-1 block text-ink-muted">
              Address (synthetic)
            </label>
            <input
              id="tib-address"
              value={addressValue}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, town"
              className="h-9 w-full rounded-card border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-primary"
            />
          </div>
          <div>
            <label htmlFor="tib-callback" className="eyebrow mb-1 block text-ink-muted">
              Callback (synthetic)
            </label>
            <input
              id="tib-callback"
              value={callback}
              onChange={(e) => setCallback(e.target.value)}
              className="num h-9 w-full rounded-card border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        {mutation.isError && (
          <p role="alert" className="rounded-card border border-critical/30 bg-critical-tint px-3 py-2 text-xs text-critical">
            {pendingCase ? `Case ${pendingCase.id} created, but dispatch failed: ` : 'Could not create the case: '}
            {(mutation.error as Error).message}
          </p>
        )}

        <Button
          size="lg"
          block
          icon="🚑"
          loading={mutation.isPending}
          disabled={!ready}
          onClick={() => mutation.mutate()}
          className={cx(!ready && 'opacity-60')}
        >
          {pendingCase ? `Retry dispatch of ${pendingCase.id}` : 'Create case & dispatch ambulance'}
        </Button>
        {!incident && (
          <p className="text-xs text-ink-muted">Set the incident location first: it is geocoded from the call, or search an address / click on the map.</p>
        )}
        <p className="text-[11px] leading-snug text-ink-muted">
          The crew receives address and callback number. Hospitals only ever get the minimised, encrypted pre-alert.
        </p>
      </div>
    </Card>
  )
}
