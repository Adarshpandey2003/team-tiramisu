// RN rebuild of team-tiramisu/frontend/src/components/ambulance/LkwOverride.tsx. The Astryx TimeInput becomes a
// HH:MM text field (no native time picker dependency); timeInputToIso is the web's, unchanged.
import { useState } from 'react'
import { View } from 'react-native'
import { fmtTime } from '../../shared/lib/format'
import { Button } from '../../ui/Button'
import { TextField } from '../../ui/Form'
import { Group } from '../../ui/Pane'
import { Text } from '../../ui/Text'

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

/** "1430" / "14.30" / "14:30" -> "14:30" as the crew types it. */
const normaliseTime = (t: string) => {
  const digits = t.replace(/[^\d]/g, '').slice(0, 4)
  return digits.length > 2 ? `${digits.slice(0, digits.length - 2)}:${digits.slice(-2)}` : digits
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
  const [time, setTime] = useState('')
  const effective = override ?? serverLkw
  const iso = time ? timeInputToIso(time) : null

  return (
    <Group label="Last known well" aside={override ? <Button variant="ghost" size="sm" label="Undo correction" onPress={() => onChange(null)} /> : undefined}>
      {effective ? (
        <Text color="secondary">
          <Text weight="semibold" hasTabularNumbers>
            {fmtTime(effective)}
          </Text>
          {override ? ', corrected on scene' : ', from the call'}
          {override && pending ? '. It is sent with the first RACE item.' : ''}
        </Text>
      ) : (
        <Text color="secondary">Unknown. Ask the patient and bystanders when they last saw them well.</Text>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <View style={{ width: 150 }}>
          <TextField label="Correct the time" value={time} onChange={(t) => setTime(normaliseTime(t))} placeholder="HH:MM" keyboardType="number-pad" />
        </View>
        <Button
          size="md"
          label="Set"
          isDisabled={!iso}
          onPress={() => {
            if (iso) onChange(iso)
          }}
        />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {PRESETS_MIN.map((m) => (
          <Button key={m} size="md" variant="secondary" label={`${m >= 60 ? `${m / 60} h` : `${m} min`} ago`} onPress={() => onChange(new Date(Date.now() - m * 60_000).toISOString())} />
        ))}
      </View>
    </Group>
  )
}
