import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { postStatus } from '../../api/client'
import type { Case, CaseStatus, StatusEvent } from '../../api/types'
import { cx, fmtTime } from '../../lib/format'
import { statusRank, upsertCase } from './caseCache'
import { errorText } from './InlineError'

const STEPS: { event: StatusEvent; status: CaseStatus; label: string; icon: string; time: (c: Case) => string | null }[] = [
  { event: 'on_scene', status: 'on_scene', label: 'On scene', icon: '⛑', time: (c) => c.timestamps.on_scene },
  { event: 'transporting', status: 'transporting', label: 'Transporting', icon: '🚑', time: () => null },
  { event: 'arrived', status: 'arrived', label: 'Arrived', icon: '🏥', time: (c) => c.timestamps.arrived },
]

/** Sticky bottom bar with the three crew status buttons -> POST /api/cases/{id}/status. */
export function StatusBar({ c }: { c: Case }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState<StatusEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rank = statusRank(c.status)
  const closed = c.status === 'closed' || c.status === 'treated'
  const nextIdx = STEPS.findIndex((s) => statusRank(s.status) > rank)

  const send = async (event: StatusEvent) => {
    setBusy(event)
    setError(null)
    try {
      upsertCase(qc, await postStatus(c.id, event))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="shrink-0 border-t border-line bg-canvas px-4 py-3">
      {error && (
        <div role="alert" className="mb-2 text-center text-sm text-critical">
          Status not sent: {error}
        </div>
      )}
      <div className="mx-auto grid max-w-5xl grid-cols-3 gap-3">
        {STEPS.map((s, i) => {
          const done = statusRank(s.status) <= rank
          const isNext = i === nextIdx
          const t = s.time(c)
          return (
            <button
              key={s.event}
              type="button"
              disabled={done || closed || busy !== null}
              aria-pressed={done}
              onClick={() => void send(s.event)}
              className={cx(
                'flex h-16 items-center justify-center gap-3 rounded-card border font-mono text-lg font-semibold transition-colors',
                'disabled:cursor-not-allowed',
                done
                  ? 'border-secure/40 bg-secure-tint text-secure'
                  : isNext
                    ? 'border-primary bg-primary text-white hover:bg-primary-strong'
                    : 'border-line bg-canvas text-ink-soft hover:bg-surface disabled:opacity-50',
              )}
            >
              {busy === s.event ? (
                <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <span aria-hidden>{done ? '✓' : s.icon}</span>
              )}
              <span>{s.label}</span>
              {done && t && <span className="num text-sm font-normal">{fmtTime(t)}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
