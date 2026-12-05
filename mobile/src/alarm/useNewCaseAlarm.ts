// New-case alarm: a case newly assigned to this unit (WebSocket case.dispatched / case.created / case.updated, or a
// new id on the 30 s refetch: both land in the unit's case list) rings once per case id. Cases already there when the
// list first loads do not ring. Acknowledged ids are kept in memory only.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Case } from '../shared/api/types'

/** The sound + vibration stop by themselves after this; the alert stays on screen until acknowledged. */
export const ALARM_RING_MS = 30_000

export interface NewCaseAlarm {
  /** The first unacknowledged new case, or null. */
  alert: Case | null
  /** More new cases waiting behind it. */
  waiting: number
  ringing: boolean
  acknowledge: (id: string) => void
}

export function useNewCaseAlarm(unitId: string, cases: Case[], loaded: boolean): NewCaseAlarm {
  const known = useRef<Set<string> | null>(null)
  const [queue, setQueue] = useState<string[]>([])
  const [ringUntil, setRingUntil] = useState(0)
  const [, setTick] = useState(0)

  useEffect(() => {
    known.current = null
    setQueue([])
    setRingUntil(0)
  }, [unitId])

  useEffect(() => {
    if (!loaded) return
    const ids = cases.map((c) => c.id)
    if (known.current === null) {
      known.current = new Set(ids) // the list as the crew opens the app: no alarm for these
      return
    }
    const fresh = ids.filter((id) => !known.current!.has(id))
    if (!fresh.length) return
    for (const id of fresh) known.current.add(id)
    setQueue((q) => [...q, ...fresh.filter((id) => !q.includes(id))])
    setRingUntil(Date.now() + ALARM_RING_MS)
  }, [cases, loaded])

  // Stop ringing on time (re-render once the deadline passes).
  useEffect(() => {
    const left = ringUntil - Date.now()
    if (left <= 0) return
    const id = setTimeout(() => setTick((n) => n + 1), left + 50)
    return () => clearTimeout(id)
  }, [ringUntil])

  const open = queue.filter((id) => cases.some((c) => c.id === id))
  const alert = cases.find((c) => c.id === open[0]) ?? null

  const acknowledge = useCallback((id: string) => {
    setQueue((q) => {
      const rest = q.filter((x) => x !== id)
      if (!rest.length) setRingUntil(0)
      return rest
    })
  }, [])

  return { alert, waiting: Math.max(0, open.length - 1), ringing: !!alert && Date.now() < ringUntil, acknowledge }
}
