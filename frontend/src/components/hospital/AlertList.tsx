import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { List, ListItem } from '@astryxdesign/core/List'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import { Lock } from 'lucide-react'
import type { Hospital, RelayRecord } from '../../api/types'
import { fmtRelative, STRATEGY_PLAIN } from '../../lib/format'
import { Group } from '../ui/Pane'
import type { CaseLocalState } from './useCaseLocalState'
import type { AlertView } from './useDecryptedAlerts'
import { EtaCountdown } from './EtaCountdown'
import { recordKey } from './records'

export interface InboxRow {
  record: RelayRecord
  view: AlertView
}

export interface AlertListProps {
  /** Rows addressed to this hospital, in display order. */
  own: InboxRow[]
  /** Sealed rows for other hospitals: shown so the encryption is visible, never readable here. */
  others: RelayRecord[]
  hasData: boolean
  isLoading: boolean
  error: string | null
  onRetry: () => void
  local: (caseId: string) => CaseLocalState
  hospitals: Record<string, Hospital>
  selectedKey: string | null
  onSelect: (r: RelayRecord) => void
  /** Ciphertexts that arrived over the socket a moment ago. */
  fresh: ReadonlySet<string>
  now: number
}

/** The inbox: this hospital's pre-alerts first (opened in this tab), then other hospitals' alerts as locked ciphertext. */
export function AlertList({ own, others, hasData, isLoading, error, onRetry, local, hospitals, selectedKey, onSelect, fresh, now }: AlertListProps) {
  return (
    <div className="flex flex-col gap-6">
      {error && (
        <Banner
          status="error"
          title="Pre-alerts could not be loaded"
          description={hasData ? `${error}. Showing the last list.` : error}
          endContent={<Button size="sm" label="Try again" onClick={onRetry} />}
        />
      )}

      {isLoading && !hasData ? (
        <div className="flex flex-col gap-2" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={64} index={i} />
          ))}
        </div>
      ) : (
        <>
          <Group label="For you">
            {own.length === 0 ? (
              <Text as="p" color="secondary">
                Nothing yet. A pre-alert appears here the moment an ambulance sends it.
              </Text>
            ) : (
              <List hasDividers density="spacious" edge="outset">
                {own.map(({ record, view }) => {
                  const k = recordKey(record)
                  const isNew = fresh.has(k)
                  if (view.kind !== 'open') {
                    return (
                      <ListItem
                        key={k}
                        startContent={
                          view.kind === 'pending' ? (
                            <Spinner size="sm" aria-label="Opening" />
                          ) : (
                            <span className={view.kind === 'failed' ? 'text-error' : 'text-secondary'}>
                              <Icon icon={Lock} size="sm" color="inherit" />
                            </span>
                          )
                        }
                        label={
                          <span className="flex flex-wrap items-center gap-2">
                            <Text weight="semibold" hasTabularNumbers>
                              {record.case_id}
                            </Text>
                            {isNew && <Badge variant="info" label="New" />}
                          </span>
                        }
                        description={
                          <Text type="supporting" color={view.kind === 'failed' ? 'inherit' : 'secondary'} className={view.kind === 'failed' ? 'text-error' : undefined}>
                            {view.kind === 'pending'
                              ? 'Opening with your key'
                              : view.kind === 'failed'
                                ? 'Your key cannot open it'
                                : 'Sealed. Load your key to read it.'}
                          </Text>
                        }
                        endContent={
                          <Text type="supporting" color="secondary">
                            {fmtRelative(record.created_at, now)}
                          </Text>
                        }
                      />
                    )
                  }
                  const p = view.payload
                  return (
                    <ListItem
                      key={k}
                      isSelected={selectedKey === k}
                      onClick={() => onSelect(record)}
                      align="first-line"
                      label={
                        <span className="flex flex-wrap items-center gap-2">
                          <Text weight="semibold" hasTabularNumbers>
                            {p.case_id}
                          </Text>
                          {isNew && <Badge variant="info" label="New" />}
                          {p.lvo_suspected && <Badge variant="error" label="Suspected large-vessel occlusion" />}
                        </span>
                      }
                      description={
                        <Text type="supporting" color="secondary">
                          RACE {p.race ?? 'not scored'}, {p.unit_id ?? 'no unit'}, {(STRATEGY_PLAIN[p.strategy] ?? p.strategy).toLowerCase()}
                        </Text>
                      }
                      endContent={<EtaCountdown etaIso={p.eta_iso} arrivedAt={local(p.case_id).status.arrived} now={now} />}
                    />
                  )
                })}
              </List>
            )}
          </Group>

          {others.length > 0 && (
            <Group label="Sealed for other hospitals">
              <List hasDividers density="balanced" edge="outset">
                {others.map((r) => (
                  <ListItem
                    key={recordKey(r)}
                    align="first-line"
                    startContent={
                      <span className="text-secondary">
                        <Icon icon={Lock} size="sm" color="inherit" />
                      </span>
                    }
                    label={<Text color="secondary">{hospitals[r.target_hospital_id]?.name ?? r.target_hospital_id}</Text>}
                    description={
                      <span aria-label="Encrypted content" className="block min-w-0">
                        <Text type="code" size="sm" color="secondary" maxLines={1}>
                          {r.ciphertext_b64.slice(0, 120)}
                        </Text>
                      </span>
                    }
                    endContent={
                      <Text type="supporting" color="secondary">
                        {fmtRelative(r.created_at, now)}
                      </Text>
                    }
                  />
                ))}
              </List>
              <Text type="supporting" color="secondary">
                Only the receiving hospital's key opens these. You can see that they exist, never what is inside.
              </Text>
            </Group>
          )}
        </>
      )}
    </div>
  )
}
