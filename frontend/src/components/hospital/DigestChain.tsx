import { useState } from 'react'
import type { LedgerEntry } from '../../api/client'
import { cx, fmtTime } from '../../lib/format'

export interface DigestChainProps {
  entries: LedgerEntry[] | undefined
  isLoading: boolean
  error: string | null
  /** Digests this browser can attribute to the selected case (sealed record digest + logged milestones). */
  caseDigests: ReadonlySet<string>
  caseId: string | null
  /** How many of the most recent entries are shown inline. */
  inline?: number
}

const shortHash = (d: string) => `${d.slice(0, 4)}…`

/**
 * The public digest ledger as a chain of short hashes. Entries carry no case id or content: the hospital can only
 * recognise the digests it was told about (the one inside its sealed relay row and those of milestones it logged).
 */
export function DigestChain({ entries, isLoading, error, caseDigests, caseId, inline = 8 }: DigestChainProps) {
  const [open, setOpen] = useState(false)
  const list = entries ?? []
  const shown = list.slice(-inline).reverse() // newest first
  const matched = list.filter((e) => caseDigests.has(e.digest)).length

  return (
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-center gap-3">
        <span className="shrink-0 text-sm font-semibold text-ink">Verifiable chain</span>
        <div
          className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1 [scrollbar-width:none]"
          aria-label="Latest ledger digests, newest first"
        >
          {error && !entries ? (
            <span className="text-xs text-warn-strong">Ledger unavailable: {error}</span>
          ) : isLoading && !entries ? (
            <span className="text-xs text-ink-muted">Loading ledger…</span>
          ) : shown.length === 0 ? (
            <span className="text-xs text-ink-muted">No digests yet</span>
          ) : (
            shown.map((e, i) => {
              const mine = caseDigests.has(e.digest)
              return (
                <span key={`${e.digest}-${i}`} className="flex shrink-0 items-center gap-2">
                  {i > 0 && (
                    <span aria-hidden className="text-[10px] text-ink-muted">
                      ←
                    </span>
                  )}
                  <span
                    title={`${e.event} · ${e.digest} · ${fmtTime(e.ts)}`}
                    className={cx(
                      'num inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs',
                      mine ? 'border-secure/40 bg-secure-tint text-secure-strong' : 'border-line bg-surface text-ink-soft',
                    )}
                  >
                    {mine && <span aria-hidden>✓</span>}
                    {e.event} {shortHash(e.digest)}
                  </span>
                </span>
              )
            })
          )}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="shrink-0 font-mono text-xs text-ink-soft hover:text-ink"
        >
          {open ? 'Hide' : 'Audit log'} ({list.length})
        </button>
      </div>
      <p className="mt-0.5 text-[11px] text-ink-muted">
        salted SHA-256 digests · no case content · simulated public ledger (Hedera-ready)
        {caseId && matched > 0 && (
          <span className="text-secure">
            {' '}
            · {matched} digest{matched === 1 ? '' : 's'} of {caseId} recognised
          </span>
        )}
      </p>

      {open && (
        <div className="mt-2 max-h-56 overflow-auto rounded-card border border-line">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-surface">
              <tr className="eyebrow">
                <th className="px-3 py-1.5 font-normal">Time</th>
                <th className="px-3 py-1.5 font-normal">Event</th>
                <th className="px-3 py-1.5 font-normal">SHA-256 digest</th>
              </tr>
            </thead>
            <tbody>
              {[...list].reverse().map((e, i) => (
                <tr
                  key={`${e.digest}-${i}`}
                  className={cx('border-t border-line', caseDigests.has(e.digest) && 'bg-secure-tint')}
                >
                  <td className="num px-3 py-1 text-ink-soft">{fmtTime(e.ts)}</td>
                  <td className="px-3 py-1 text-ink">{e.event}</td>
                  <td className="num break-all px-3 py-1 text-ink-soft">{e.digest}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line bg-surface px-3 py-1.5 text-[11px] text-ink-soft">
            Each digest = SHA-256(random salt ‖ event facts). The salts stay off-ledger; erasing a case deletes them, so
            its digests can no longer be linked to anything.
          </p>
        </div>
      )}
    </div>
  )
}
