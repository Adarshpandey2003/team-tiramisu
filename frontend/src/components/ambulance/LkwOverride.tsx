import { Button } from '@astryxdesign/core/Button'
import { Text } from '@astryxdesign/core/Text'
import { TimeInput, type ISOTimeString } from '@astryxdesign/core/TimeInput'
import { useState } from 'react'
import { fmtTime } from '../../lib/format'
import { Group } from '../ui/Pane'

const PRESETS_MIN = [30, 60, 120]

/** "HH:MM" today (or yesterday if that would be in the future) -> ISO UTC. */
export function timeInputToIso(hhmm: string, now: number = Date.now()): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  const d = new Date(now)
  d.setHours(h, min, 0, 0)
  if (d.getTime() > now + 5 * 60_000) d.setDate(d.getDate() - 1)
  return d.toISOString()
}

/** Crew correction of last known well: on scene the crew often learns a better time than dispatch had. */
export function LkwOverride({
  serverLkw,
  override,
  pending,
  onChange,
}: {
  /** LKW currently stored on the case (from dispatch or an earlier correction). */
  serverLkw: string | null
  /** Local correction (null = none). */
  override: string | null
  /** True while the correction can only be sent together with the first RACE item. */
  pending: boolean
  onChange: (iso: string | null) => void
}) {
  const [time, setTime] = useState<ISOTimeString | undefined>(undefined)
  const effective = override ?? serverLkw

  return (
    <Group
      label="Last known well"
      aside={override ? <Button variant="ghost" size="sm" label="Undo correction" onClick={() => onChange(null)} /> : undefined}
    >
      <Text color="secondary">
        {effective ? (
          <>
            <Text weight="semibold" hasTabularNumbers color="primary">
              {fmtTime(effective)}
            </Text>
            {override ? ', corrected on scene' : ', from the call'}
            {override && pending ? '. It is sent with the first RACE item.' : ''}
          </>
        ) : (
          'Unknown. Ask the patient and bystanders when they last saw them well.'
        )}
      </Text>
      <div className="flex flex-wrap items-end gap-2">
        <TimeInput label="Correct the time" size="lg" value={time} onChange={setTime} width={160} />
        <Button
          size="lg"
          label="Set"
          isDisabled={!time}
          onClick={() => {
            const iso = time ? timeInputToIso(String(time)) : null
            if (iso) onChange(iso)
          }}
        />
        <span className="mx-1 hidden h-10 w-px self-end bg-border sm:block" aria-hidden />
        {PRESETS_MIN.map((m) => (
          <Button
            key={m}
            size="lg"
            variant="ghost"
            label={`${m >= 60 ? `${m / 60} h` : `${m} min`} ago`}
            onClick={() => onChange(new Date(Date.now() - m * 60_000).toISOString())}
          />
        ))}
      </div>
    </Group>
  )
}
