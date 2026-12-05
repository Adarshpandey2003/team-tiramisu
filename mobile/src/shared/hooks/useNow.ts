// GENERATED COPY of team-tiramisu/frontend/src/hooks/useNow.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
import { useEffect, useState } from 'react'

/** Current time in epoch ms, re-rendering every `intervalMs` (default 1 s). Pass 0 to freeze. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!intervalMs || intervalMs <= 0) return
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}
