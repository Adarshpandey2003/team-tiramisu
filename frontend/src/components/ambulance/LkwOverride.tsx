import { useState } from 'react'
import { Button } from '../Button'
import { cx, fmtTime } from '../../lib/format'

const PRESETS_MIN = [30, 60, 120]

/** "HH:MM" today (or yesterday if that would be in the future) -> ISO UTC. */
export function timeInputToIso(hhmm: string, now: number = Date.now()): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  const d = new Date(now)
  d.setHours(h, min, 0, 0)
  if (d.getTime() > now + 5 * 60_000) d.setDate(d.getDate() - 1)
  return d.toISOString()
}

/** Paramedic correction of last-known-well (on scene the crew often learns a better LKW than dispatch had). */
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
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const effective = override ?? serverLkw

  const apply = () => {
    const iso = timeInputToIso(text)
    setInvalid(iso === null)
    if (iso) onChange(iso)
  }

  return (
    <div className="rounded-card border border-line bg-canvas p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="text-base font-medium text-ink">Last known well</div>
          <div className="text-xs text-ink-soft">
            {effective ? (
              <>
                <span className="num font-semibold text-ink">{fmtTime(effective)}</span>
                {override ? ' · corrected on scene' : ' · from dispatch'}
                {override && pending && ' · sent with the first RACE item'}
              </>
            ) : (
              'Unknown: ask the patient and bystanders when they were last seen well'
            )}
          </div>
        </div>
        {override && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            Undo correction
          </Button>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="lkw-time">
          Last known well time
        </label>
        <input
          id="lkw-time"
          type="time"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setInvalid(false)
          }}
          className={cx(
            'num h-12 rounded-card border bg-canvas px-3 text-lg text-ink outline-none focus:border-primary',
            invalid ? 'border-critical' : 'border-line',
          )}
        />
        <Button size="lg" variant="secondary" onClick={apply} disabled={!text}>
          Set LKW
        </Button>
        <span className="mx-1 h-8 w-px bg-line" aria-hidden />
        {PRESETS_MIN.map((m) => (
          <Button
            key={m}
            size="lg"
            variant="ghost"
            className="border-line"
            onClick={() => onChange(new Date(Date.now() - m * 60_000).toISOString())}
          >
            −{m >= 60 ? `${m / 60} h` : `${m} min`}
          </Button>
        ))}
      </div>
      {invalid && <div className="mt-1 text-xs text-critical">Enter a time as HH:MM.</div>}
    </div>
  )
}
