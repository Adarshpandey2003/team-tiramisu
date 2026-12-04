import { Badge } from '@astryxdesign/core/Badge'
import { Icon } from '@astryxdesign/core/Icon'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { Text } from '@astryxdesign/core/Text'
import { ShieldCheck } from 'lucide-react'
import type { Unit } from '../../api/client'
import type { Hospital, PrealertPayload, RelayRecord } from '../../api/types'
import { fmtRelative, fmtStrategy, fmtTime, STRATEGY_PLAIN } from '../../lib/format'
import { LkwClock } from '../LkwClock'
import { RaceGauge } from '../RaceGauge'
import { PaneSection } from '../ui/Pane'
import { headline, prepChecklist } from './checklist'
import { EtaCountdown } from './EtaCountdown'
import { PrepChecklist } from './PrepChecklist'
import type { CaseLocalState, ChecklistKey } from './useCaseLocalState'

export interface AlertDetailProps {
  record: RelayRecord
  payload: PrealertPayload
  hospital: Hospital | undefined
  unit: Unit | undefined
  local: CaseLocalState
  now: number
  onToggleCheck: (key: ChecklistKey) => void
}

/** One opened pre-alert: when the patient arrives, how severe it looks, what is known, and what to prepare. */
export function AlertDetail({ record, payload: p, hospital, unit, local, now, onToggleCheck }: AlertDetailProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-6">
        <EtaCountdown etaIso={p.eta_iso} arrivedAt={local.status.arrived} now={now} size="hero" />
        <RaceGauge score={p.race} size={128} />
      </div>

      <Text as="p" type="large" weight="medium">
        {headline(p, hospital)}
      </Text>

      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        <LkwClock lkwIso={p.last_known_well} size="md" now={now} />
        <MetadataList label={{ position: 'start', width: 120 }}>
          <MetadataListItem label="Blood thinners">
            {p.anticoagulants === true ? (
              <Badge variant="error" label="Yes: check before lysis" />
            ) : p.anticoagulants === null ? (
              <Badge variant="warning" label="Unknown: ask on arrival" />
            ) : (
              <Text>No</Text>
            )}
          </MetadataListItem>
          <MetadataListItem label="Age">
            <Text hasTabularNumbers>{p.age_band ? `${p.age_band} years` : 'Unknown'}</Text>
          </MetadataListItem>
          <MetadataListItem label="Route">
            <Text>
              {STRATEGY_PLAIN[p.strategy] ?? fmtStrategy(p.strategy)}{' '}
              <Text color="secondary">({fmtStrategy(p.strategy).toLowerCase()})</Text>
            </Text>
          </MetadataListItem>
          <MetadataListItem label="Ambulance">
            <Text>
              {p.unit_id ?? 'Not named'}
              {unit && <Text color="secondary">, {unit.name.split(' (')[0]}</Text>}
            </Text>
          </MetadataListItem>
        </MetadataList>
      </div>

      <div className="flex items-start gap-3 rounded-lg bg-success-muted px-4 py-3 text-on-success-muted">
        <span className="pt-0.5">
          <Icon icon={ShieldCheck} size="sm" color="inherit" />
        </span>
        <div className="flex flex-col gap-0.5">
          <Text weight="semibold" color="inherit">
            Opened in this browser with your key
          </Text>
          <Text type="supporting" color="inherit">
            No name, no address, no exact location: only what the stroke team needs. Sealed at {fmtTime(record.created_at)}; the
            server deletes its sealed copy {fmtRelative(record.expires_at, now)}.
          </Text>
        </div>
      </div>

      <PaneSection title="Get ready">
        <PrepChecklist items={prepChecklist(p, hospital, now)} checked={local.checklist} onToggle={onToggleCheck} />
      </PaneSection>
    </div>
  )
}
