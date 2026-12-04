import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { List, ListItem } from '@astryxdesign/core/List'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Text } from '@astryxdesign/core/Text'
import type { Scenario } from '../../api/client'
import { useScenarios } from '../../hooks/useHospitals'
import { fmtMinutes } from '../../lib/format'
import { errorText } from './errorText'

export interface ScenarioListProps {
  activeId: string | null
  onSelect: (s: Scenario) => void
}

/** Demo places from GET /api/region/scenarios. Picking one sets the patient and drops the pin there. */
export function ScenarioList({ activeId, onSelect }: ScenarioListProps) {
  const { data, isPending, isError, error, refetch } = useScenarios()

  if (isPending) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={52} index={i} />
        ))}
      </div>
    )
  }
  if (isError) {
    return (
      <Banner
        status="warning"
        title="Example places unavailable"
        description={errorText(error)}
        endContent={<Button size="sm" label="Try again" onClick={() => void refetch()} />}
      />
    )
  }
  if (!data.length) {
    return <Text color="secondary">No example places. Click anywhere on the map instead.</Text>
  }

  return (
    <List hasDividers density="balanced" edge="outset">
      {data.map((s) => (
        <ListItem
          key={s.id}
          isSelected={s.id === activeId}
          onClick={() => onSelect(s)}
          label={<Text weight="semibold">{s.name}</Text>}
          description={
            <Text type="supporting" color="secondary" hasTabularNumbers>
              RACE {s.race}, {fmtMinutes(s.lkw_minutes_ago)} since last known well{s.anticoagulants ? ', blood thinners' : ''}
            </Text>
          }
        />
      ))}
    </List>
  )
}
