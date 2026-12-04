// Hospital view: sealed pre-alerts decrypted in the browser with the hospital's own key; others stay locked.
// Plaintext never leaves this tab. The server only ever sees ciphertext, public keys and salted digests.
import { AlertDialog } from '@astryxdesign/core/AlertDialog'
import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Spinner } from '@astryxdesign/core/Spinner'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { useToast } from '@astryxdesign/core/Toast'
import { Padlock, Relay } from '@lucasmarkes/hairline/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  ApiError,
  deleteCase,
  getLedger,
  getPubkeys,
  listPrealerts,
  postStatus,
  queryKeys,
  type DeleteResult,
  type LedgerEvent,
} from '../api/client'
import type { PrealertPayload, RelayRecord, StatusEvent, WsEvent } from '../api/types'
import { LiveState } from '../components/dispatch/ActiveCases'
import { AlertDetail } from '../components/hospital/AlertDetail'
import { AlertList, type InboxRow } from '../components/hospital/AlertList'
import { AuditTrail } from '../components/hospital/AuditTrail'
import { KeyPicker } from '../components/hospital/KeyLoader'
import { recordKey } from '../components/hospital/records'
import { StatusButtons, type HospitalStatusEvent } from '../components/hospital/StatusButtons'
import { useCaseLocalState } from '../components/hospital/useCaseLocalState'
import { useDecryptedAlerts } from '../components/hospital/useDecryptedAlerts'
import { useHospitalKey, type HospitalKey } from '../components/hospital/useHospitalKey'
import { FigureState, Pane, PaneSection } from '../components/ui/Pane'
import { useHospitalMap, useHospitals, useUnitMap } from '../hooks/useHospitals'
import { useNow } from '../hooks/useNow'
import { useSocket } from '../hooks/useSocket'
import { toMs } from '../lib/format'

const LEDGER_EVENT: Record<HospitalStatusEvent, LedgerEvent> = { arrived: 'arrival', needle: 'needle', groin: 'groin' }
const STATUS_EVENTS: StatusEvent[] = ['on_scene', 'transporting', 'arrived', 'needle', 'groin', 'closed']
const ALERTS_KEY = queryKeys.prealerts(null) // all hospitals' rows: others render locked
const FRESH_MS = 30_000
const TOAST_MS = 8000

type OpenRow = InboxRow & { view: { kind: 'open'; payload: PrealertPayload } }

const errText = (e: unknown): string | null =>
  e ? (e instanceof ApiError || e instanceof Error ? e.message : 'Unexpected error') : null

function describeErasure(r: DeleteResult): string {
  const rows = `${r.erased.relay_rows} sealed pre-alert${r.erased.relay_rows === 1 ? '' : 's'}`
  const salts = `${r.erased.salts} ledger salt${r.erased.salts === 1 ? '' : 's'}`
  return `Erased ${r.case_id}: case record${r.erased.case ? '' : ' (already gone)'}, ${rows} and ${salts} deleted. Its ledger entries can no longer be linked to anyone.`
}

/** Remount per hospital so selection and key state never leak between hospitals. */
export default function HospitalRoute() {
  const { hospitalId = '' } = useParams()
  return <HospitalPage key={hospitalId} hospitalId={hospitalId} />
}

function HospitalPage({ hospitalId }: { hospitalId: string }) {
  const qc = useQueryClient()
  const now = useNow(1000)
  const showToast = useToast()
  const notify = useCallback((body: string) => showToast({ body, autoHideDuration: TOAST_MS }), [showToast])

  const hospitalsQ = useHospitals()
  const hospitalMap = useHospitalMap()
  const unitMap = useUnitMap()
  const hospital = hospitalMap[hospitalId]

  const pubkeysQ = useQuery({ queryKey: queryKeys.pubkeys, queryFn: ({ signal }) => getPubkeys(signal), staleTime: 5 * 60_000 })
  const alertsQ = useQuery({
    queryKey: ALERTS_KEY,
    queryFn: ({ signal }) => listPrealerts(null, signal),
    refetchInterval: 30_000,
  })
  const ledgerQ = useQuery({ queryKey: queryKeys.ledger, queryFn: ({ signal }) => getLedger(signal), refetchInterval: 15_000 })

  const key = useHospitalKey(hospitalId, pubkeysQ.data)
  const view = useDecryptedAlerts(alertsQ.data, hospitalId, key.pair)
  const local = useCaseLocalState(hospitalId)

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null)
  const [eraseId, setEraseId] = useState<string | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  /** Own case ids whose sealed row was removed (so a following case.deleted is still recognised as ours). */
  const withdrawn = useRef(new Set<string>())
  /** Case ids erased from this tab: the erase response gives the detailed message, so socket echoes stay quiet. */
  const erasedHere = useRef(new Set<string>())

  const markFresh = useCallback((ct: string) => {
    setFresh((s) => new Set(s).add(ct))
    window.setTimeout(
      () =>
        setFresh((s) => {
          const n = new Set(s)
          n.delete(ct)
          return n
        }),
      FRESH_MS,
    )
  }, [])

  // ---------- live updates (ciphertext and status times only; never plaintext) ----------
  const updateRecords = useCallback(
    (fn: (rows: RelayRecord[]) => RelayRecord[]) =>
      qc.setQueryData<RelayRecord[]>(ALERTS_KEY, (old) => (old ? fn(old) : old)),
    [qc],
  )

  const onEvent = useCallback(
    (e: WsEvent) => {
      const caseId = e.case_id
      switch (e.type) {
        case 'hello':
          void qc.invalidateQueries({ queryKey: ALERTS_KEY })
          void qc.invalidateQueries({ queryKey: queryKeys.ledger })
          return
        case 'prealert.new': {
          const rec = e.data.record as RelayRecord | undefined
          if (!rec) return
          updateRecords((rows) => [
            rec,
            ...rows.filter((r) => !(r.case_id === rec.case_id && r.target_hospital_id === rec.target_hospital_id)),
          ])
          if (rec.target_hospital_id === hospitalId) {
            markFresh(rec.ciphertext_b64)
            notify(`New pre-alert ${rec.case_id} for you.`)
          }
          break
        }
        case 'prealert.deleted': {
          const rec = e.data.record as RelayRecord | undefined
          if (rec?.target_hospital_id === hospitalId && !erasedHere.current.has(rec.case_id)) {
            // Rerouted elsewhere or erased; an erasure is followed by case.deleted (which then names it).
            withdrawn.current.add(rec.case_id)
            notify(`Pre-alert ${rec.case_id} was withdrawn: the crew chose another hospital, or it was erased.`)
          }
          updateRecords((rows) =>
            rows.filter((r) => (rec ? r.ciphertext_b64 !== rec.ciphertext_b64 : !(caseId && r.case_id === caseId))),
          )
          break
        }
        case 'status.changed': {
          const ev = e.data.event as StatusEvent | undefined
          const at = (e.data.at as string | undefined) ?? e.ts
          if (caseId && ev && STATUS_EVENTS.includes(ev)) local.setStatus(caseId, ev, at)
          break
        }
        case 'case.deleted':
          if (!caseId) return
          {
            const wasOurs =
              withdrawn.current.has(caseId) ||
              qc
                .getQueryData<RelayRecord[]>(ALERTS_KEY)
                ?.some((r) => r.case_id === caseId && r.target_hospital_id === hospitalId)
            updateRecords((rows) => rows.filter((r) => r.case_id !== caseId))
            local.forget(caseId)
            if (wasOurs && !erasedHere.current.has(caseId))
              notify(`${caseId} was erased everywhere: case, sealed pre-alert and ledger salts.`)
          }
          break
        default:
          return
      }
      void qc.invalidateQueries({ queryKey: queryKeys.ledger })
    },
    [qc, updateRecords, hospitalId, markFresh, notify, local],
  )
  const ws = useSocket('hospital', hospitalId || null, onEvent)

  // ---------- inbox: open alerts by arrival (soonest first, arrived last), then still-sealed ones ----------
  const getLocal = local.get
  const { own, others } = useMemo(() => {
    const rows = alertsQ.data ?? []
    const eta = (x: InboxRow) => (x.view.kind === 'open' && x.view.payload.eta_iso ? toMs(x.view.payload.eta_iso) : Infinity)
    const arrived = (x: InboxRow) => Boolean(getLocal(x.record.case_id).status.arrived)
    const own: InboxRow[] = rows
      .filter((r) => r.target_hospital_id === hospitalId)
      .map((record) => ({ record, view: view(record) }))
      .sort((a, b) => {
        const ao = a.view.kind === 'open'
        if (ao !== (b.view.kind === 'open')) return ao ? -1 : 1
        if (arrived(a) !== arrived(b)) return arrived(a) ? 1 : -1
        return eta(a) - eta(b) || b.record.created_at.localeCompare(a.record.created_at)
      })
    const others = rows
      .filter((r) => r.target_hospital_id !== hospitalId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
    return { own, others }
  }, [alertsQ.data, hospitalId, view, getLocal])

  const openRows = own.filter((x): x is OpenRow => x.view.kind === 'open')
  const selected = openRows.find((x) => x.record.case_id === selectedCaseId) ?? openRows[0] ?? null
  const selectedId = selected?.record.case_id ?? null
  const selectedLocal = selectedId ? getLocal(selectedId) : null
  const onTheWay = openRows.filter((x) => !getLocal(x.record.case_id).status.arrived).length
  const stillSealed = own.length - openRows.length

  // ---------- mutations ----------
  const statusM = useMutation({
    mutationFn: async ({ caseId, event }: { caseId: string; event: HospitalStatusEvent }) => {
      const before = await getLedger().then((l) => l.length).catch(() => null)
      const c = await postStatus(caseId, event)
      // Keep only the timestamp; the rest of the response is discarded (the hospital only needs its own milestone).
      const at = c.timestamps[event] ?? new Date().toISOString()
      let digest: string | null = null
      if (before !== null) {
        const after = await getLedger().catch(() => null)
        if (after) {
          qc.setQueryData(queryKeys.ledger, after)
          digest = after.slice(before).find((x) => x.event === LEDGER_EVENT[event])?.digest ?? null
        }
      }
      return { caseId, event, at, digest }
    },
    onSuccess: ({ caseId, event, at, digest }) => {
      local.setStatus(caseId, event, at)
      if (digest) local.addDigest(caseId, { event: LEDGER_EVENT[event], digest })
    },
  })

  const eraseM = useMutation({
    mutationFn: (caseId: string) => {
      erasedHere.current.add(caseId)
      return deleteCase(caseId)
    },
    onSuccess: (res) => {
      setEraseId(null)
      updateRecords((rows) => rows.filter((r) => r.case_id !== res.case_id))
      local.forget(res.case_id)
      setSelectedCaseId(null)
      notify(describeErasure(res))
      void qc.invalidateQueries({ queryKey: queryKeys.ledger })
      void qc.invalidateQueries({ queryKey: queryKeys.cases })
    },
    onError: (err) => notify(`Not erased: ${errText(err)}`),
  })

  const caseDigests = useMemo(() => {
    const s = new Set<string>()
    if (selected?.record.digest) s.add(selected.record.digest)
    selectedLocal?.digests.forEach((d) => s.add(d.digest))
    return s
  }, [selected, selectedLocal])

  const unknownHospital = hospitalsQ.isSuccess && !hospital
  const needsKey = !key.restoring && (!key.pair || key.status === 'mismatch')
  const headline = key.pair
    ? onTheWay === 0
      ? 'No patient on the way'
      : `${onTheWay} patient${onTheWay === 1 ? '' : 's'} on the way`
    : stillSealed > 0
      ? `${stillSealed} sealed pre-alert${stillSealed === 1 ? '' : 's'} for you`
      : 'No pre-alert for you'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-border bg-surface px-5 py-2">
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <Text weight="semibold">{headline}</Text>
          {hospital?.thrombectomy && <Badge label="Thrombectomy centre" />}
          {hospital?.stroke_unit && <Badge label="Stroke unit" />}
          {hospital && !hospital.verified && <Badge variant="warning" label="Capabilities not verified" />}
        </span>
        <span className="inline-flex flex-wrap items-center gap-x-5 gap-y-1">
          <KeyState keyState={key} />
          <LiveState live={ws.state === 'open'} state={ws.state} />
        </span>
      </div>

      {unknownHospital && (
        <div className="border-b border-border bg-surface px-5 py-3">
          <Banner status="warning" title={`${hospitalId} is not a known hospital`} description="Sign in again and pick your hospital from the list." />
        </div>
      )}

      <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-1 overflow-y-auto lg:auto-rows-auto lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)] xl:grid-cols-[minmax(340px,420px)_minmax(0,1fr)] lg:overflow-hidden">
        <Pane title="Pre-alerts" className="border-b border-border lg:border-r lg:border-b-0">
          <AlertList
            own={own}
            others={others}
            hasData={alertsQ.data !== undefined}
            isLoading={alertsQ.isPending}
            error={errText(alertsQ.error)}
            onRetry={() => void alertsQ.refetch()}
            local={getLocal}
            hospitals={hospitalMap}
            selectedKey={selected ? recordKey(selected.record) : null}
            onSelect={(r) => setSelectedCaseId(r.case_id)}
            fresh={fresh}
            now={now}
          />
        </Pane>

        <Pane
          title={!selected || needsKey ? 'Patient' : selectedLocal?.status.arrived ? 'Patient in the hospital' : 'Patient on the way'}
          actions={
            selected &&
            !needsKey && (
              <>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  Case {selectedId}
                </Text>
                <Button size="sm" variant="ghost" label="Erase case" icon={<Icon icon={Trash2} size="sm" />} onClick={() => setEraseId(selectedId)} />
              </>
            )
          }
          footer={
            selected &&
            selectedLocal &&
            !needsKey && (
              <StatusButtons
                status={selectedLocal.status}
                pendingEvent={statusM.isPending && statusM.variables?.caseId === selectedId ? statusM.variables.event : null}
                error={statusM.variables?.caseId === selectedId ? errText(statusM.error) : null}
                onEvent={(event) => statusM.mutate({ caseId: selected.record.case_id, event })}
                canGroin={hospital?.thrombectomy !== false}
              />
            )
          }
        >
          {key.restoring ? (
            <Waiting text="Looking for your key in this tab" />
          ) : needsKey ? (
            <div className="mx-auto flex w-full max-w-md flex-col gap-6 py-6">
              <FigureState
                figure={Padlock}
                title="Load your key to read pre-alerts"
                description={`Pre-alerts for ${hospital?.name ?? hospitalId} are sealed. Only ${hospitalId}.key opens them, here in this browser.`}
              />
              <KeyPicker hospitalId={hospitalId} keyState={key} />
            </div>
          ) : selected && selectedLocal ? (
            <div className="flex flex-col gap-6">
              <AlertDetail
                key={selected.record.ciphertext_b64}
                record={selected.record}
                payload={selected.view.payload}
                hospital={hospital}
                unit={selected.view.payload.unit_id ? unitMap[selected.view.payload.unit_id] : undefined}
                local={selectedLocal}
                now={now}
                onToggleCheck={(k) => local.toggleCheck(selected.record.case_id, k)}
              />
              <PaneSection title="Audit trail">
                <AuditTrail entries={ledgerQ.data} isLoading={ledgerQ.isPending} error={errText(ledgerQ.error)} caseDigests={caseDigests} />
              </PaneSection>
            </div>
          ) : own.some((x) => x.view.kind === 'pending') ? (
            <Waiting text="Opening your pre-alerts" />
          ) : (
            <div className="flex min-h-full items-center justify-center py-10">
              <FigureState
                figure={Relay}
                play={ws.state === 'open'}
                title="Waiting for a pre-alert"
                description="When an ambulance sends one to you, it opens here by itself: the countdown, the RACE score and what to prepare."
              />
            </div>
          )}
        </Pane>
      </div>

      <AlertDialog
        isOpen={eraseId !== null}
        onOpenChange={(o) => !o && setEraseId(null)}
        title={`Erase case ${eraseId ?? ''}?`}
        description="This deletes the case, every sealed pre-alert and its ledger salts, for every role. It cannot be undone."
        actionLabel="Erase case"
        isActionLoading={eraseM.isPending}
        onAction={() => eraseId && eraseM.mutate(eraseId)}
      />
    </div>
  )
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="flex min-h-full items-center justify-center gap-2 py-10">
      <Spinner size="sm" aria-label={text} />
      <Text color="secondary">{text}</Text>
    </div>
  )
}

/** Whether this tab holds the hospital's key, in words. */
function KeyState({ keyState: key }: { keyState: HospitalKey }) {
  const [variant, text] =
    key.status === 'match'
      ? (['success', 'Key loaded, this tab only'] as const)
      : key.status === 'mismatch'
        ? (['error', 'Wrong key'] as const)
        : key.status === 'unverified'
          ? (['warning', 'Key loaded, not checked yet'] as const)
          : key.status === 'unpublished'
            ? (['warning', 'Key loaded, nothing to check it against'] as const)
            : key.restoring
              ? (['neutral', 'Looking for a key'] as const)
              : (['warning', 'No key loaded'] as const)
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot variant={variant} label={text} />
      <Text type="supporting" color="secondary">
        {text}
      </Text>
      {key.pair && <Button size="sm" variant="ghost" label="Remove key" tooltip="Forget the key in this tab" onClick={key.clear} />}
    </span>
  )
}
