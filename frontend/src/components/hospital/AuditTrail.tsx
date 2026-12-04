import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Icon } from '@astryxdesign/core/Icon'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Table, type TableColumn } from '@astryxdesign/core/Table'
import { Text } from '@astryxdesign/core/Text'
import { Check } from 'lucide-react'
import type { LedgerEntry, LedgerEvent } from '../../api/client'
import { fmtTime, truncateMiddle } from '../../lib/format'

const STEP: Record<LedgerEvent, string> = {
  alarm: 'Call received',
  routing: 'Destination decided',
  prealert: 'Pre-alert sealed',
  arrival: 'Patient arrived',
  needle: 'Lysis started',
  groin: 'Thrombectomy started',
}

type Row = { id: string; e: LedgerEntry; mine: boolean }

export interface AuditTrailProps {
  entries: LedgerEntry[] | undefined
  isLoading: boolean
  error: string | null
  /** Digests this browser can attribute to the selected case (its sealed record and the milestones logged here). */
  caseDigests: ReadonlySet<string>
}

/**
 * The public ledger, seen from this hospital. Entries carry no case id or content; this tab recognises only the
 * digests it was given (inside its sealed pre-alert) and those of the milestones it logged itself.
 */
export function AuditTrail({ entries, isLoading, error, caseDigests }: AuditTrailProps) {
  const list = entries ?? []
  const mine = list.filter((e) => caseDigests.has(e.digest))
  const rows: Row[] = [...list].reverse().map((e, i) => ({ id: `${i}-${e.digest}`, e, mine: caseDigests.has(e.digest) }))

  const columns: TableColumn<Row>[] = [
    {
      key: 'time',
      header: 'Time',
      width: { type: 'pixel', value: 72 },
      renderCell: ({ e }) => (
        <Text type="supporting" hasTabularNumbers>
          {fmtTime(e.ts)}
        </Text>
      ),
    },
    {
      key: 'step',
      header: 'Step',
      width: { type: 'pixel', value: 200 },
      renderCell: ({ e, mine: m }) => (
        <span className="inline-flex items-center gap-1.5">
          {m && (
            <span className="text-success">
              <Icon icon={Check} size="sm" color="inherit" label="This case" />
            </span>
          )}
          <Text type="supporting" weight={m ? 'semibold' : undefined}>
            {STEP[e.event] ?? e.event}
          </Text>
        </span>
      ),
    },
    {
      key: 'digest',
      header: 'Fingerprint (SHA-256)',
      renderCell: ({ e }) => (
        <Text type="code" size="sm" color="secondary" maxLines={1}>
          {e.digest}
        </Text>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <Text as="p" color="secondary">
        Every step leaves a fingerprint on a public ledger. Nobody can read the case from it, but anyone can check that
        the step happened, and when.
      </Text>

      {error && !entries ? (
        <Text color="inherit" className="text-on-warning-muted">
          The ledger is unavailable right now: {error}
        </Text>
      ) : isLoading && !entries ? (
        <Skeleton height={96} />
      ) : mine.length === 0 ? (
        <Text color="secondary">No step of this case is on the ledger yet.</Text>
      ) : (
        <ol className="flex flex-col" aria-label="This case on the ledger">
          {mine.map((e, i) => (
            <li key={`${e.digest}-${i}`} className="flex items-center justify-between gap-4 border-t border-border py-2.5 first:border-t-0">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span className="text-success">
                  <Icon icon={Check} size="sm" color="inherit" />
                </span>
                <Text weight="semibold">{STEP[e.event] ?? e.event}</Text>
                <Text color="secondary" hasTabularNumbers>
                  {fmtTime(e.ts)}
                </Text>
              </span>
              <Text type="code" size="sm" color="secondary">
                {truncateMiddle(e.digest, 8, 4)}
              </Text>
            </li>
          ))}
        </ol>
      )}

      {list.length > 0 && (
        <Collapsible defaultIsOpen={false} trigger={<Text weight="semibold">Whole public ledger ({list.length} entries)</Text>}>
          <div className="flex flex-col gap-2 pt-2">
            <div className="max-h-72 overflow-auto rounded-lg border border-border">
              <Table<Row> data={rows} idKey="id" columns={columns} />
            </div>
            <Text type="supporting" color="secondary">
              Each fingerprint is SHA-256 of a random salt and the facts of one step. The salts stay off the ledger.
              Erasing a case deletes them, so its fingerprints can no longer be linked to anything.
            </Text>
          </div>
        </Collapsible>
      )}
    </div>
  )
}
