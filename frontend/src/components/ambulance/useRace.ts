import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { submitRace } from '../../api/client'
import { raceTotal, type Case, type RaceItems } from '../../api/types'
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

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'waiting-race' } // only anticoagulants/LKW changed: the endpoint needs RACE items
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: number }
  | { kind: 'error'; message: string }

/**
 * The crew's RACE items, blood thinners and LKW correction. Every change is POSTed (debounced, one request in flight
 * at a time) to /api/cases/{id}/race, which re-runs the routing decision with phase="scene". Call it in a component
 * keyed by case id, so the draft resets per case.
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

  // single-flight submit with a trailing re-send for changes made while a request is running
  const latest = useRef(draft)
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
      const d = latest.current
      if (d.touched.length === 0) return
      inFlight.current = true
      if (mounted.current) setSave({ kind: 'saving' })
      try {
        // Only what the crew set: a null would wipe the time and answer from the call.
        const updated = await submitRace(caseId, {
          items: d.items,
          ...(d.lkw ? { lkw_iso: d.lkw } : {}),
          ...(d.anticoag !== 'unknown' ? { anticoagulants: fromAnticoag(d.anticoag) } : {}),
        })
        upsertCase(qc, updated)
        if (mounted.current && !again.current) setSave({ kind: 'saved', at: Date.now() })
      } catch (err) {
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

  const update = (next: Draft) => {
    setDraft(next)
    latest.current = next
    if (timer.current !== null) window.clearTimeout(timer.current)
    if (next.touched.length === 0) {
      timer.current = null
      setSave({ kind: 'waiting-race' })
      return
    }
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
      update({
        ...draft,
        items: { ...draft.items, [key]: value } as RaceItems,
        touched: draft.touched.includes(key) ? draft.touched : [...draft.touched, key],
      }),
    setSide: (side: Side) => update({ ...draft, items: { ...draft.items, hemiparesis_side: side } }),
    setAnticoag: (anticoag: Anticoag) => update({ ...draft, anticoag }),
    setLkw: (lkw: string | null) => update({ ...draft, lkw }),
  }
}

export type Race = ReturnType<typeof useRace>
