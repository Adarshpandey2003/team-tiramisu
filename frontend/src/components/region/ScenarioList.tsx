import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { List, ListItem } from '@astryxdesign/core/List'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Text } from '@astryxdesign/core/Text'
import type { Scenario, TimeProfile } from '../../api/types'
import { useScenarios } from '../../hooks/useHospitals'
import { fmtMinutes } from '../../lib/format'
import { errorText } from './errorText'

export interface ScenarioListProps {
  activeId: string | null
  onSelect: (s: Scenario) => void
  /** The scene LKW of a handout case depends on the time profile. */
  profile?: TimeProfile
}

/** Conditions of a handout case in a few words: "daylight, fog". */
function conditions(s: Scenario): string | null {
  const parts = [s.daylight === true ? 'daylight' : s.daylight === false ? 'dark' : null, s.weather || null].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

/** The handout SHOW cases from GET /api/region/scenarios. Picking one sets the patient and drops the pin there. */
export function ScenarioList({ activeId, onSelect, profile }: ScenarioListProps) {
  const { data, isPending, isError, error, refetch } = useScenarios(profile)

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
      {data.map((s) => {
        const cond = conditions(s)
        return (
          <ListItem
            key={s.id}
            isSelected={s.id === activeId}
            onClick={() => onSelect(s)}
            align="first-line"
            label={<Text weight="semibold">{s.name}</Text>}
            description={
              <span className="flex flex-col gap-1.5">
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {s.nearest_town ? `${s.nearest_town}. ` : ''}RACE {s.race}, {fmtMinutes(s.lkw_minutes_ago)} since last known well
                  {s.anticoagulants ? ', blood thinners' : ''}
                  {cond ? `. ${cond}` : ''}
                </Text>
                {(s.helicopter_available || s.onset_known === false) && (
                  <span className="flex flex-wrap gap-1.5">
                    {s.helicopter_available && <Badge variant="info" label="🚁 Helicopter available" />}
                    {s.onset_known === false && <Badge variant="warning" label="Wake-up" />}
                  </span>
                )}
              </span>
            }
          />
        )
      })}
    </List>
  )
}
