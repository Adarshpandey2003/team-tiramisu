import { Badge } from '@astryxdesign/core/Badge'
import { Banner } from '@astryxdesign/core/Banner'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Text } from '@astryxdesign/core/Text'
import type { ReactNode } from 'react'
import type { ExtractResponse, StrokeSigns } from '../../api/types'
import { cx, fmtRelative, fmtTime } from '../../lib/format'
import { ModelBadge } from '../ModelBadge'
import { Group } from '../ui/Pane'

const SIGNS: { key: keyof StrokeSigns; label: string }[] = [
  { key: 'face', label: 'Face drooping' },
  { key: 'arm', label: 'Arm weakness' },
  { key: 'speech', label: 'Speech problems' },
  { key: 'leg', label: 'Leg weakness' },
  { key: 'gaze', label: 'Eyes turned to one side' },
  { key: 'vision', label: 'Vision loss' },
  { key: 'neglect', label: 'Ignores one side' },
]

const MIMIC_LABEL: Record<string, string> = {
  hypoglycaemia: 'Low blood sugar: check glucose',
  seizure: 'Seizure',
  migraine: 'Migraine',
  intoxication: 'Intoxication',
  head_trauma: 'Head injury',
  syncope: 'Fainting',
}
const mimicLabel = (tag: string) => MIMIC_LABEL[tag] ?? tag.replace(/_/g, ' ')

function SignTile({ label, value }: { label: string; value: boolean | null }) {
  return (
    <div
      className={cx(
        'flex min-h-11 items-center justify-between gap-2 rounded-md px-3 py-2',
        value === true ? 'bg-error-muted text-on-error-muted' : value === false ? 'bg-muted' : 'border border-dashed border-border-strong',
      )}
    >
      <Text type="supporting" color="inherit" weight={value === true ? 'medium' : 'normal'}>
        {label}
      </Text>
      <Text type="supporting" color={value === true ? 'inherit' : 'secondary'} weight={value === true ? 'semibold' : 'normal'}>
        {value === true ? 'Yes' : value === false ? 'No' : 'Unknown'}
      </Text>
    </div>
  )
}

const Missing = ({ label = 'Not mentioned yet' }: { label?: string }) => <Badge variant="warning" label={label} />

export interface ExtractionCardProps {
  result: ExtractResponse | null
  error?: string | null
  updatedAt?: number | null
  now?: number
}

/** Header status for the extraction: reading, or waiting for more words. */
export function ExtractionStatus({ loading, pending }: { loading?: boolean; pending?: boolean }) {
  if (!loading && !pending) return null
  return (
    <span className="inline-flex items-center gap-1.5">
      {loading && <Spinner size="sm" aria-label="Reading the call" />}
      <Text type="supporting" color="secondary">
        {loading ? 'Reading the call' : 'Waiting for more words'}
      </Text>
    </span>
  )
}

/** What the language model picked up from the call. It only extracts; it never decides anything clinical. */
export function ExtractionCard({ result, error, updatedAt, now }: ExtractionCardProps) {
  const ex = result?.extraction
  const signs = ex?.stroke_signs

  let lkw: ReactNode = <Missing />
  if (result?.lkw_iso) {
    lkw = (
      <span className="flex flex-col gap-0.5">
        <Text weight="semibold" hasTabularNumbers>
          {fmtTime(result.lkw_iso)}, {fmtRelative(result.lkw_iso, now)}
        </Text>
        {ex?.last_known_well && (
          <Text type="supporting" color="secondary">
            Caller said: <span>“{ex.last_known_well}”</span>
          </Text>
        )}
      </span>
    )
  } else if (ex?.last_known_well) {
    lkw = (
      <span className="flex flex-col gap-1">
        <Missing label="No clock time yet" />
        <Text type="supporting" color="secondary">
          Caller said: <span>“{ex.last_known_well}”</span>
        </Text>
      </span>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <Banner
          status="error"
          title="Could not read the call"
          description={`${error}. ${result ? 'Showing the last result.' : 'Trying again with the next words.'}`}
        />
      )}

      <Group label="Stroke signs" aside={result?.fast_positive ? <Badge variant="error" label="FAST positive" /> : undefined}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SIGNS.map((s) => (
            <SignTile key={s.key} label={s.label} value={signs?.[s.key] ?? null} />
          ))}
        </div>
      </Group>

      <Group label="Details">
        <MetadataList label={{ position: 'start', width: 150 }}>
          <MetadataListItem label="Last known well">
            <span className="flex flex-wrap items-center gap-1.5">
              {lkw}
              {ex?.wake_up_stroke && <Badge variant="warning" label="Woke up with symptoms" />}
              {ex?.onset_witnessed === true && <Badge label="Witnessed" />}
              {ex?.onset_witnessed === false && !ex.wake_up_stroke && <Badge variant="warning" label="Not witnessed" />}
            </span>
          </MetadataListItem>
          <MetadataListItem label="Age">
            {ex?.age == null ? <Missing /> : <Text hasTabularNumbers>{ex.age}</Text>}
          </MetadataListItem>
          <MetadataListItem label="Blood thinners">
            {ex?.anticoagulants == null ? (
              <Missing />
            ) : ex.anticoagulants ? (
              <Text weight="semibold" className="text-error" color="inherit">
                Yes: no thrombolysis
              </Text>
            ) : (
              <Text>No</Text>
            )}
          </MetadataListItem>
          <MetadataListItem label="Address from call">
            {ex?.location_text || ex?.location_query ? (
              <span className="flex flex-col gap-0.5">
                <Text>{ex.location_query ?? ex.location_text}</Text>
                {ex.location_query && ex.location_text && ex.location_query !== ex.location_text && (
                  <Text type="supporting" color="secondary">
                    Heard: “{ex.location_text}”
                  </Text>
                )}
              </span>
            ) : (
              <Missing />
            )}
          </MetadataListItem>
          <MetadataListItem label="Other possible cause">
            {ex?.stroke_mimic_hints.length ? (
              <span className="flex flex-wrap gap-1.5">
                {ex.stroke_mimic_hints.map((m) => (
                  <Badge key={m} variant="warning" label={mimicLabel(m)} />
                ))}
              </span>
            ) : (
              <Text color="secondary">{ex ? 'Nothing mentioned' : 'Not mentioned yet'}</Text>
            )}
          </MetadataListItem>
        </MetadataList>
      </Group>

      {result && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <ModelBadge health={result} showLatency />
          {updatedAt && (
            <Text type="supporting" color="secondary">
              Updated {fmtRelative(updatedAt, now)}
            </Text>
          )}
        </div>
      )}
    </div>
  )
}
