// GENERATED COPY of team-tiramisu/frontend/src/components/ambulance/useRace.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { patchCase, submitRace } from '../../api/client'
import { raceTotal, type Case, type RaceItems, type UpdateCaseRequest } from '../../api/types'
import { upsertCase } from './caseCache'
import { errorText } from './InlineError'

export const LVO_THRESHOLD = 5
const DEBOUNCE_MS = 400

export type ScoredKey = Exclude<keyof RaceItems, 'hemiparesis_side'>
export type Side = RaceItems['hemiparesis_side']
export type Anticoag = 'yes' | 'no' | 'unknown'

const ZERO: RaceItems = {
  facial_palsy: 0,
  arm_motor: 0,
  leg_motor: 0,
  head_gaze_deviation: 0,
  aphasia_or_agnosia: 0,
  hemiparesis_side: null,
}
const ALL_KEYS: ScoredKey[] = ['facial_palsy', 'arm_motor', 'leg_motor', 'head_gaze_deviation', 'aphasia_or_agnosia']

const toAnticoag = (v: boolean | null): Anticoag => (v === true ? 'yes' : v === false ? 'no' : 'unknown')
const fromAnticoag = (v: Anticoag): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null)

interface Draft {
  items: RaceItems
  touched: ScoredKey[]
  anticoag: Anticoag
  /** Crew correction of last known well (null = none). */
  lkw: string | null
}

/** What still has to reach the server: RACE items (POST /race) and/or fact corrections (PATCH). */
interface Pending {
  race: boolean
  patch: UpdateCaseRequest
}
const NOTHING: Pending = { race: false, patch: {} }
const hasWork = (p: Pending) => p.race || Object.keys(p.patch).length > 0

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: number }
  | { kind: 'error'; message: string }

/**
 * The crew's RACE items, blood thinners and LKW correction. Changes are sent debounced, one request in flight at a
 * time: RACE items to POST /api/cases/{id}/race, blood thinners (back to unknown too) and LKW to PATCH
 * /api/cases/{id}. Both re-run the routing decision. Call it in a component keyed by case id, so the draft resets
 * per case.
 */
export function useRace(c: Case) {
  const qc = useQueryClient()
  const [draft, setDraft] = useState<Draft>(() => ({
    items: c.race_items ?? ZERO,
    touched: c.race_items ? ALL_KEYS : [],
    anticoag: toAnticoag(c.anticoagulants),
    lkw: null,
  }))
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  // LKW before any correction on this tablet: undoing the correction restores it on the server
  const [originalLkw] = useState(c.lkw_iso)

  // single-flight submit with a trailing re-send for changes made while a request is running
  const latest = useRef(draft)
  const pending = useRef<Pending>(NOTHING)
  const timer = useRef<number | null>(null)
  const inFlight = useRef(false)
  const again = useRef(false)
  const mounted = useRef(true)
  const caseId = c.id

  const flush = useCallback(async () => {
    const run = async (): Promise<void> => {
      timer.current = null
      if (inFlight.current) {
        again.current = true
        return
      }
      const job = pending.current
      if (!hasWork(job)) return
      pending.current = NOTHING
      inFlight.current = true
      if (mounted.current) setSave({ kind: 'saving' })
      try {
        if (Object.keys(job.patch).length > 0) upsertCase(qc, await patchCase(caseId, job.patch))
        if (job.race) upsertCase(qc, await submitRace(caseId, { items: latest.current.items }))
        if (mounted.current && !again.current) setSave({ kind: 'saved', at: Date.now() })
      } catch (err) {
        // keep the unsent part (newer edits win) so Try again or the next change sends it again
        const newer = pending.current
        pending.current = { race: job.race || newer.race, patch: { ...job.patch, ...newer.patch } }
        if (mounted.current) setSave({ kind: 'error', message: errorText(err) })
      } finally {
        inFlight.current = false
        if (again.current) {
          again.current = false
          void run()
        }
      }
    }
    await run()
  }, [caseId, qc])

  // flush a pending change when the form unmounts (case switch / navigation) so no RACE entry is lost
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        void flush()
      }
    }
  }, [flush])

  const update = (next: Draft, change: Partial<Pending>) => {
    setDraft(next)
    latest.current = next
    const p = pending.current
    pending.current = { race: p.race || !!change.race, patch: { ...p.patch, ...change.patch } }
    if (!hasWork(pending.current)) return
    if (timer.current !== null) window.clearTimeout(timer.current)
    setSave({ kind: 'dirty' })
    timer.current = window.setTimeout(() => void flush(), DEBOUNCE_MS)
  }

  const scored = draft.touched.length
  const score = scored > 0 ? raceTotal(draft.items) : null
  return {
    draft,
    save,
    flush,
    scored,
    score,
    lvo: score !== null && score >= LVO_THRESHOLD,
    setItem: (key: ScoredKey, value: number) =>
      update(
        {
          ...draft,
          items: { ...draft.items, [key]: value } as RaceItems,
          touched: draft.touched.includes(key) ? draft.touched : [...draft.touched, key],
        },
        { race: true },
      ),
    // the side only changes the item-5 wording: it rides along once at least one item is scored
    setSide: (side: Side) => update({ ...draft, items: { ...draft.items, hemiparesis_side: side } }, { race: draft.touched.length > 0 }),
    setAnticoag: (anticoag: Anticoag) => update({ ...draft, anticoag }, { patch: { anticoagulants: fromAnticoag(anticoag) } }),
    setLkw: (lkw: string | null) => update({ ...draft, lkw }, { patch: { lkw_iso: lkw ?? originalLkw } }),
  }
}

export type Race = ReturnType<typeof useRace>
