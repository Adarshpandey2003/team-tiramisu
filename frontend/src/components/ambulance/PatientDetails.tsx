import { Icon } from '@astryxdesign/core/Icon'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Text } from '@astryxdesign/core/Text'
import { CircleAlert, TriangleAlert } from 'lucide-react'
import type { Case } from '../../api/types'
import { mimicLabel, STROKE_SIGNS } from '../../lib/format'
import { LkwClock } from '../LkwClock'
import { Group } from '../ui/Pane'
import { LkwOverride } from './LkwOverride'
import type { Anticoag, Race } from './useRace'

/** The on-scene left column: the clock, who the patient is, what is known about them, and what the caller saw. */
export function PatientDetails({ c, race }: { c: Case; race: Race }) {
  const reported = STROKE_SIGNS.filter((s) => c.extraction?.stroke_signs[s.key] === true)
  const mimics = c.extraction?.stroke_mimic_hints ?? []
  const onset = c.extraction?.wake_up_stroke
    ? 'Woke up with the symptoms, so the onset time is unknown.'
    : c.extraction?.onset_witnessed
      ? 'Someone saw it start.'
      : null

  return (
    <div className="flex flex-col gap-7">
      {/* The same quiet panel as the RACE meter opposite. */}
      <div className="flex flex-col gap-2 rounded-lg bg-muted p-4">
        <LkwClock lkwIso={race.draft.lkw ?? c.lkw_iso} size="lg" />
        {onset && <Text color="secondary">{onset}</Text>}
      </div>

      <span className="flex flex-col">
        <Text type="label" color="secondary">
          Age
        </Text>
        <Text type="large" weight="semibold" hasTabularNumbers>
          {c.age !== null ? `${c.age} years` : 'Unknown'}
        </Text>
      </span>

      <Group label="Medical history">
        <span className="flex flex-wrap items-center justify-between gap-3">
          <Text weight="semibold">Blood thinners</Text>
          <span className="w-72 max-w-full">
            <SegmentedControl label="Blood thinners" size="lg" layout="fill" value={race.draft.anticoag} onChange={(v) => race.setAnticoag(v as Anticoag)}>
              <SegmentedControlItem value="yes" label="Yes" />
              <SegmentedControlItem value="no" label="No" />
              <SegmentedControlItem value="unknown" label="Unknown" />
            </SegmentedControl>
          </span>
        </span>
        <Text type="supporting" color="secondary">
          {race.draft.anticoag === 'unknown' && c.anticoagulants !== null
            ? `The case keeps the last answer (${c.anticoagulants ? 'Yes' : 'No'}): it can be corrected to Yes or No, not back to Unknown.`
            : 'DOAC, warfarin or heparin usually rule out thrombolysis.'}
        </Text>
        {mimics.map((m) => (
          <span key={m} className="flex min-h-12 items-center gap-3 rounded-lg bg-muted px-4 py-2">
            <Icon icon={TriangleAlert} size="sm" color="warning" />
            <Text weight="medium">From the call: {mimicLabel(m)}</Text>
          </span>
        ))}
      </Group>

      <Group label="The caller reported">
        {reported.length > 0 ? (
          <span className="grid gap-2 sm:grid-cols-2">
            {reported.map((s) => (
              <span key={s.key} className="flex min-h-14 items-center gap-3 rounded-lg bg-muted px-4 py-3">
                <Icon icon={CircleAlert} size="sm" color="error" />
                <Text weight="semibold">{s.label}</Text>
              </span>
            ))}
          </span>
        ) : (
          <Text color="secondary">No stroke signs were reported on the call.</Text>
        )}
      </Group>

      <LkwOverride serverLkw={c.lkw_iso} override={race.draft.lkw} pending={race.scored === 0} onChange={race.setLkw} />
    </div>
  )
}
