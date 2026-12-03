// Hospital view: sealed pre-alerts decrypted in the browser with the hospital's own key; others stay locked.
// Plaintext never leaves this tab. The server only ever sees ciphertext, public keys and salted digests.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
import { TopBarSlot } from '../components/AppShell'
import { Button } from '../components/Button'
import { Chip } from '../components/Chip'
import { EmptyState } from '../components/EmptyState'
import { Eyebrow } from '../components/Eyebrow'
import { StatusDot } from '../components/StatusDot'
import { AlertDetail } from '../components/hospital/AlertDetail'
import { AlertList } from '../components/hospital/AlertList'
import { recordKey } from '../components/hospital/records'
import { DigestChain } from '../components/hospital/DigestChain'
import { HospitalHeader } from '../components/hospital/HospitalHeader'
import { KeyLoader } from '../components/hospital/KeyLoader'
import type { HospitalStatusEvent } from '../components/hospital/StatusButtons'
import { useCaseLocalState } from '../components/hospital/useCaseLocalState'
import { useDecryptedAlerts } from '../components/hospital/useDecryptedAlerts'
import { useHospitalKey } from '../components/hospital/useHospitalKey'
import { useHospitalMap, useHospitals, useUnitMap } from '../hooks/useHospitals'
import { useNow } from '../hooks/useNow'
import { useSocket } from '../hooks/useSocket'

const LEDGER_EVENT: Record<HospitalStatusEvent, LedgerEvent> = { arrived: 'arrival', needle: 'needle', groin: 'groin' }
const STATUS_EVENTS: StatusEvent[] = ['on_scene', 'transporting', 'arrived', 'needle', 'groin', 'closed']
const ALERTS_KEY = queryKeys.prealerts(null) // all hospitals' rows: others render locked
const FRESH_MS = 6000
const NOTICE_MS = 9000

interface Notice {
  id: number
  tone: 'primary' | 'secure' | 'warn'
  text: string
}

const errText = (e: unknown): string | null =>
  e ? (e instanceof ApiError || e instanceof Error ? e.message : 'Unexpected error') : null

function describeErasure(r: DeleteResult): string {
  const rows = `${r.erased.relay_rows} relay row${r.erased.relay_rows === 1 ? '' : 's'}`
  const salts = `${r.erased.salts} digest salt${r.erased.salts === 1 ? '' : 's'}`
  return `${r.case_id} erased: case record ${r.erased.case ? 'deleted' : 'already gone'}, ${rows} and ${salts} deleted. Its ledger digests can no longer be linked to anything.`
}

/** Remount per hospital so selection, notices and key state never leak between hospitals. */
export default function HospitalRoute() {
  const { hospitalId = '' } = useParams()
  return <HospitalPage key={hospitalId} hospitalId={hospitalId} />
}

function HospitalPage({ hospitalId }: { hospitalId: string }) {
  const qc = useQueryClient()
  const now = useNow(1000)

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

  // ---------- transient UI state ----------
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<Notice | null>(null)
  const noticeSeq = useRef(0)
  /** Own case ids whose sealed row was removed (so a following case.deleted is still recognised as ours). */
  const withdrawn = useRef(new Set<string>())
  /** Case ids erased from this tab: the erase response gives the detailed notice, so WS echoes stay quiet. */
  const erasedHere = useRef(new Set<string>())
  const keyInputId = `hospital-key-${hospitalId}`

  const notify = useCallback((tone: Notice['tone'], text: string) => {
    noticeSeq.current += 1
    setNotice({ id: noticeSeq.current, tone, text })
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice((n) => (n?.id === notice.id ? null : n)), NOTICE_MS)
    return () => window.clearTimeout(t)
  }, [notice])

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

  // ---------- live updates (ciphertext + status times only; never plaintext) ----------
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
            notify('primary', `New pre-alert ${rec.case_id} addressed to ${hospitalId}.`)
          }
          break
        }
        case 'prealert.deleted': {
          const rec = e.data.record as RelayRecord | undefined
          if (rec?.target_hospital_id === hospitalId && !erasedHere.current.has(rec.case_id)) {
            // Rerouted elsewhere or erased; an erasure is followed by case.deleted (which then names it).
            withdrawn.current.add(rec.case_id)
            notify('warn', `Pre-alert ${rec.case_id} was withdrawn (rerouted to another hospital or erased).`)
          }
          updateRecords((rows) =>
            rows.filter((r) =>
              rec ? r.ciphertext_b64 !== rec.ciphertext_b64 : !(caseId && r.case_id === caseId),
            ),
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
            if (wasOurs && !erasedHere.current.has(caseId)) notify('secure', `${caseId} was erased everywhere (case, sealed alert and digest salts).`)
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

  // ---------- selection ----------
  const ownOpen = useMemo(() => {
    const rows = (alertsQ.data ?? []).filter((r) => r.target_hospital_id === hospitalId)
    return rows
      .map((r) => ({ record: r, v: view(r) }))
      .filter((x): x is { record: RelayRecord; v: { kind: 'open'; payload: PrealertPayload } } =>
        x.v.kind === 'open',
      )
      .sort((a, b) => b.record.created_at.localeCompare(a.record.created_at))
  }, [alertsQ.data, hospitalId, view])
  const selected = ownOpen.find((x) => x.record.case_id === selectedCaseId) ?? ownOpen[0] ?? null
  const selectedId = selected?.record.case_id ?? null
  const selectedLocal = selectedId ? local.get(selectedId) : null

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
      updateRecords((rows) => rows.filter((r) => r.case_id !== res.case_id))
      local.forget(res.case_id)
      setSelectedCaseId(null)
      notify('secure', describeErasure(res))
      void qc.invalidateQueries({ queryKey: queryKeys.ledger })
      void qc.invalidateQueries({ queryKey: queryKeys.cases })
    },
  })

  const onErase = () => {
    if (!selectedId) return
    const ok = window.confirm(
      `Erase case ${selectedId}?\n\nThis deletes the case, every sealed pre-alert and the digest salts for all roles. It cannot be undone.`,
    )
    if (ok) eraseM.mutate(selectedId)
  }

  const caseDigests = useMemo(() => {
    const s = new Set<string>()
    if (selected?.record.digest) s.add(selected.record.digest)
    selectedLocal?.digests.forEach((d) => s.add(d.digest))
    return s
  }, [selected, selectedLocal])

  const openKeyPicker = () => document.getElementById(keyInputId)?.click()

  // ---------- render ----------
  if (hospitalsQ.isSuccess && !hospital) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-6">
        <EmptyState
          icon="🏥"
          title={`Unknown hospital "${hospitalId}"`}
          hint="Pick the hospital whose pre-alerts you want to receive."
        />
        <ul className="grid gap-2 sm:grid-cols-2">
          {hospitalsQ.data
            .filter((h) => h.stroke_unit || h.thrombectomy)
            .map((h) => (
              <li key={h.id}>
                <Link
                  to={`/hospital/${encodeURIComponent(h.id)}`}
                  className="block rounded-card border border-line px-3 py-2 hover:border-primary hover:bg-primary-tint"
                >
                  <span className="num text-xs text-ink-soft">{h.id}</span>
                  <span className="block text-sm text-ink">{h.name}</span>
                </Link>
              </li>
            ))}
        </ul>
      </div>
    )
  }

  const keyChip =
    key.status === 'match' ? (
      <Chip tone="secure" icon="🔑">
        Key loaded · this browser only
      </Chip>
    ) : key.status === 'mismatch' ? (
      <Chip tone="critical" icon="🔑">
        Wrong key
      </Chip>
    ) : key.status === 'none' ? (
      <Chip tone="neutral" icon="🔒">
        No key
      </Chip>
    ) : (
      <Chip tone="warn" icon="🔑">
        Key not verified
      </Chip>
    )

  return (
    <div className="flex min-h-full flex-col">
      <TopBarSlot>
        <span className="hidden items-center gap-3 md:flex">
          {keyChip}
          <StatusDot
            state={ws.state === 'open' ? 'ok' : ws.state === 'idle' ? 'idle' : 'warn'}
            label={ws.state === 'open' ? 'Live' : 'Reconnecting'}
            pulse={ws.state !== 'open'}
          />
        </span>
      </TopBarSlot>

      <div className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 p-4 lg:p-6">
        <HospitalHeader hospitalId={hospitalId} hospital={hospital} hospitals={hospitalsQ.data} />

        {notice && (
          <div
            role="status"
            className={
              notice.tone === 'secure'
                ? 'rounded-card border border-secure/30 bg-secure-tint px-4 py-2 text-sm text-secure-strong'
                : notice.tone === 'warn'
                  ? 'rounded-card border border-warn/30 bg-warn-tint px-4 py-2 text-sm text-warn-strong'
                  : 'rounded-card border border-primary/30 bg-primary-tint px-4 py-2 text-sm text-primary'
            }
          >
            {notice.text}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[minmax(320px,2fr)_3fr]">
          <div className="min-w-0 space-y-5">
            <KeyLoader
              hospitalId={hospitalId}
              hospitalName={hospital?.name ?? hospitalId}
              keyState={key}
              pubkeysOk={pubkeysQ.isError ? false : pubkeysQ.isSuccess ? true : undefined}
              inputId={keyInputId}
            />
            <AlertList
              hospitalId={hospitalId}
              records={alertsQ.data}
              isLoading={alertsQ.isPending}
              error={errText(alertsQ.error)}
              onRetry={() => void alertsQ.refetch()}
              view={view}
              local={local.get}
              hospitals={hospitalMap}
              selectedKey={selected ? recordKey(selected.record) : null}
              onSelect={(r) => setSelectedCaseId(r.case_id)}
              fresh={fresh}
              onLoadKey={openKeyPicker}
              now={now}
            />
          </div>

          <section aria-label="Alert detail" className="min-w-0 space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <Eyebrow index={2}>Alert detail</Eyebrow>
              {selectedId && <span className="num text-xs text-ink-soft">Case ID: {selectedId}</span>}
            </div>
            {selected && selectedLocal ? (
              <AlertDetail
                key={selected.record.ciphertext_b64}
                record={selected.record}
                payload={selected.v.payload}
                hospital={hospital}
                unit={selected.v.payload.unit_id ? unitMap[selected.v.payload.unit_id] : undefined}
                local={selectedLocal}
                now={now}
                onToggleCheck={(k) => local.toggleCheck(selected.record.case_id, k)}
                onStatus={(event) => statusM.mutate({ caseId: selected.record.case_id, event })}
                pendingEvent={
                  statusM.isPending && statusM.variables?.caseId === selectedId ? statusM.variables.event : null
                }
                statusError={statusM.variables?.caseId === selectedId ? errText(statusM.error) : null}
              />
            ) : (
              <EmptyState
                icon={key.pair ? '📭' : '🔒'}
                title={key.pair ? 'No decrypted pre-alert' : 'Load the key to read pre-alerts'}
                hint={
                  key.pair
                    ? key.status === 'mismatch'
                      ? `The loaded key is not ${hospitalId}'s, so alerts addressed here cannot be opened.`
                      : `Alerts sealed for ${hospitalId} open here automatically, decrypted in this browser.`
                    : `Pre-alerts are end-to-end encrypted for ${hospitalId}. Without its secret key this page shows ciphertext only.`
                }
                action={
                  !key.pair && (
                    <Button variant="secondary" onClick={openKeyPicker}>
                      Load key file
                    </Button>
                  )
                }
                className="min-h-80"
              />
            )}
          </section>
        </div>
      </div>

      <footer className="sticky bottom-0 z-10 flex flex-wrap items-start gap-4 border-t border-line bg-canvas/95 px-4 py-2.5 backdrop-blur lg:px-6">
        <DigestChain
          entries={ledgerQ.data}
          isLoading={ledgerQ.isPending}
          error={errText(ledgerQ.error)}
          caseDigests={caseDigests}
          caseId={selectedId}
        />
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Button
            variant="danger-outline"
            size="sm"
            disabled={!selectedId}
            loading={eraseM.isPending}
            onClick={onErase}
            title="GDPR Art. 17: delete case, sealed alerts and digest salts for every role"
          >
            {selectedId ? `Erase case ${selectedId}` : 'Erase case data'}
          </Button>
          {eraseM.isError && <span className="text-xs text-critical">Erase failed: {errText(eraseM.error)}</span>}
        </div>
      </footer>
    </div>
  )
}
