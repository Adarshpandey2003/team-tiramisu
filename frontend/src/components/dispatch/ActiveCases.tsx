import { AlertDialog } from '@astryxdesign/core/AlertDialog'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Table, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { useToast } from '@astryxdesign/core/Toast'
import { Hub } from '@lucasmarkes/hairline/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { ApiError, deleteCase, dispatchCase, listCases, queryKeys } from '../../api/client'
import type { Case, CaseStatus, WsEvent } from '../../api/types'
import { useHospitalMap, useUnits } from '../../hooks/useHospitals'
import { useNow } from '../../hooks/useNow'
import { useSocket } from '../../hooks/useSocket'
import { fmtRelative, fmtStatus, fmtTime, STRATEGY_PLAIN } from '../../lib/format'
import { fmtLatLng } from '../../lib/geo'
import { FigureState } from '../ui/Pane'
import { removeCase, sortCases, unitsByDistance, upsertCase } from './caseCache'

const STATUS_VARIANT: Record<CaseStatus, 'warning' | 'info' | 'success' | 'neutral'> = {
  new: 'warning',
  dispatched: 'info',
  on_scene: 'info',
  transporting: 'info',
  arrived: 'success',
  treated: 'success',
  closed: 'neutral',
}

/** All cases (GET /api/cases), kept live by the dispatch WebSocket. Lives on the page so the tab count stays current. */
export function useLiveCases() {
  const qc = useQueryClient()
  const cases = useQuery({ queryKey: queryKeys.cases, queryFn: ({ signal }) => listCases(signal) })
  const onEvent = useCallback(
    (e: WsEvent) => {
      if (e.type === 'hello') {
        qc.invalidateQueries({ queryKey: queryKeys.cases })
        return
      }
      if (e.type === 'case.deleted' && e.case_id) {
        qc.setQueryData<Case[]>(queryKeys.cases, (old) => removeCase(old, e.case_id!))
        qc.removeQueries({ queryKey: queryKeys.case(e.case_id), exact: true })
        return
      }
      const c = e.data?.case as Case | undefined
      if (c && typeof c === 'object' && 'id' in c) {
        qc.setQueryData(queryKeys.case(c.id), c)
        qc.setQueryData<Case[]>(queryKeys.cases, (old) => upsertCase(old, c))
      } else if (e.case_id) {
        qc.invalidateQueries({ queryKey: queryKeys.cases })
      }
    },
    [qc],
  )
  const ws = useSocket('dispatch', 'main', onEvent)
  const list = useMemo(() => sortCases(cases.data ?? []), [cases.data])
  return { cases, list, open: list.filter((c) => c.status !== 'closed').length, live: ws.state === 'open', wsState: ws.state }
}

export type LiveCases = ReturnType<typeof useLiveCases>

/** Live connection state in words. */
export function LiveState({ live, state }: { live: boolean; state: string }) {
  const text = live ? 'Live' : state === 'connecting' ? 'Connecting' : 'Reconnecting'
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot variant={live ? 'success' : 'warning'} isPulsing={!live} label={text} />
      <Text type="supporting" color="secondary">
        {text}
      </Text>
    </span>
  )
}

type Row = { id: string; c: Case }

export interface ActiveCasesProps {
  data: LiveCases
  /** The case created in the current call is marked. */
  currentCaseId?: string | null
  /** Called when a case is erased (so the page can drop its reference). */
  onErased?: (caseId: string) => void
}

/** Every case with its state, plus GDPR erasure. */
export function ActiveCases({ data, currentCaseId, onErased }: ActiveCasesProps) {
  const qc = useQueryClient()
  const hmap = useHospitalMap()
  const units = useUnits()
  const now = useNow(15_000)
  const showToast = useToast()
  const [confirm, setConfirm] = useState<Case | null>(null)
  const { cases, list, open } = data

  const erase = useMutation({
    mutationFn: (id: string) => deleteCase(id),
    onSuccess: (res, id) => {
      setConfirm(null)
      qc.setQueryData<Case[]>(queryKeys.cases, (old) => removeCase(old, id))
      qc.removeQueries({ queryKey: queryKeys.case(id), exact: true })
      onErased?.(id)
      showToast({
        body: `Erased ${res.case_id}: ${res.erased.relay_rows} encrypted pre-alert${res.erased.relay_rows === 1 ? '' : 's'} and ${res.erased.salts} ledger salt${res.erased.salts === 1 ? '' : 's'} deleted. Its ledger entries can no longer be linked to anyone.`,
        autoHideDuration: 8000,
      })
    },
  })

  const sendNearest = useMutation({
    mutationFn: ({ id, unitId }: { id: string; unitId: string }) => dispatchCase(id, unitId),
    onSuccess: (c) => {
      qc.setQueryData(queryKeys.case(c.id), c)
      qc.setQueryData<Case[]>(queryKeys.cases, (old) => upsertCase(old, c))
    },
  })

  const columns: TableColumn<Row>[] = [
    {
      key: 'case',
      header: 'Case',
      width: { type: 'pixel', value: 170 },
      renderCell: ({ c }) => (
        <div className="flex flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <Text type="code" size="sm">
              {c.id}
            </Text>
            {c.id === currentCaseId && <Badge label="This call" />}
          </span>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {fmtTime(c.timestamps.call)}, {fmtRelative(c.timestamps.call, now)}
          </Text>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: { type: 'pixel', value: 140 },
      renderCell: ({ c }) => <Badge variant={STATUS_VARIANT[c.status]} label={c.status === 'new' ? 'No ambulance yet' : fmtStatus(c.status)} />,
    },
    {
      key: 'location',
      header: 'Location',
      renderCell: ({ c }) => <Text maxLines={1}>{c.location.text ?? c.address_text ?? fmtLatLng(c.location)}</Text>,
    },
    {
      key: 'unit',
      header: 'Ambulance',
      width: { type: 'pixel', value: 120 },
      renderCell: ({ c }) =>
        c.unit_id ? (
          <Text type="code" size="sm">
            {c.unit_id}
          </Text>
        ) : (
          <Text color="secondary">None</Text>
        ),
    },
    {
      key: 'target',
      header: 'Destination',
      renderCell: ({ c }) => {
        const target = c.prealert_hospital_id ?? c.target_hospital_id ?? c.decision?.recommended_hospital_id ?? null
        return (
          <div className="flex flex-col gap-0.5">
            <Text maxLines={1}>{target ? (hmap[target]?.name ?? target) : 'Not decided'}</Text>
            {c.decision && (
              <Text type="supporting" color="secondary" maxLines={1}>
                {STRATEGY_PLAIN[c.decision.recommended]}
              </Text>
            )}
          </div>
        )
      },
    },
    {
      key: 'race',
      header: 'RACE',
      width: { type: 'pixel', value: 80 },
      align: 'end',
      renderCell: ({ c }) =>
        c.race_score == null ? (
          <Text color="secondary">Not yet</Text>
        ) : (
          <Text hasTabularNumbers weight="semibold" color="inherit" className={c.race_score >= 5 ? 'text-error' : undefined}>
            {c.race_score}
          </Text>
        ),
    },
    {
      key: 'lkw',
      header: 'Last known well',
      width: { type: 'pixel', value: 140 },
      renderCell: ({ c }) => (
        <Text hasTabularNumbers color={c.lkw_iso ? 'primary' : 'secondary'}>
          {c.lkw_iso ? fmtRelative(c.lkw_iso, now) : 'Unknown'}
        </Text>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      width: { type: 'pixel', value: 220 },
      align: 'end',
      renderCell: ({ c }) => {
        const nearest = c.status === 'new' ? unitsByDistance(units.data, c.location)[0] : undefined
        return (
          <div className="flex justify-end gap-1.5">
            {nearest && (
              <Button
                size="sm"
                label={`Send ${nearest.id}`}
                isLoading={sendNearest.isPending && sendNearest.variables?.id === c.id}
                onClick={() => sendNearest.mutate({ id: c.id, unitId: nearest.id })}
              />
            )}
            <Button size="sm" variant="ghost" label="Erase" icon={<Icon icon={Trash2} size="sm" />} onClick={() => setConfirm(c)} />
          </div>
        )
      },
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Text as="h2" type="large" weight="semibold">
            Cases
          </Text>
          <Text color="secondary">
            {open} open, {list.length} in total. Changes from crews and hospitals appear here as they happen.
          </Text>
        </div>
        <LiveState live={data.live} state={data.wsState} />
      </div>

      {(erase.isError || sendNearest.isError) && (
        <Banner status="error" title="That did not work" description={((erase.error ?? sendNearest.error) as Error).message} />
      )}

      {cases.isPending ? (
        <div className="flex flex-col gap-2" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={52} index={i} />
          ))}
        </div>
      ) : cases.isError ? (
        <Banner
          status="error"
          title="Cases are unavailable"
          description={
            cases.error instanceof ApiError && cases.error.status === 0
              ? 'The backend is not reachable. The list reloads by itself when it is back.'
              : (cases.error as Error).message
          }
          endContent={<Button size="sm" label="Try again" onClick={() => cases.refetch()} />}
        />
      ) : list.length === 0 ? (
        <div className="py-10">
          <FigureState figure={Hub} title="No cases yet" description="Cases you create from calls appear here and update live." />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table<Row> data={list.map((c) => ({ id: c.id, c }))} idKey="id" columns={columns} hasHover />
        </div>
      )}

      <Text as="p" type="supporting" color="secondary">
        Erase is the GDPR right to erasure: it deletes the case, its encrypted pre-alerts and the salts of its ledger
        entries. The ledger keeps only digests that can no longer be linked to the case.
      </Text>

      <AlertDialog
        isOpen={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Erase case ${confirm?.id ?? ''}?`}
        description="This deletes the case, its encrypted pre-alerts and the salts that link its ledger entries. It cannot be undone."
        actionLabel="Erase case"
        isActionLoading={erase.isPending}
        onAction={() => confirm && erase.mutate(confirm.id)}
      />
    </div>
  )
}
