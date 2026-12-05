// GENERATED COPY of team-tiramisu/frontend/src/lib/format.ts by scripts/sync-shared.mjs — do not edit here.
// Edit it in team-tiramisu/frontend, then run `npm run sync-shared`.
// Display formatting. UI labels are English; clocks use 24 h format.

import type { StrokeSigns } from '../api/types'

type TimeInput = Date | number | string

const MINUS = '−' // typographic minus, aligns with digits in mono fonts

export function toMs(t: TimeInput): number {
  if (t instanceof Date) return t.getTime()
  if (typeof t === 'number') return t
  return Date.parse(t)
}

const pad2 = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0')

/** Minutes for display: `"38 min"`, `"1:12 h"` (>= 60). Null/NaN -> `"–"`. */
export function fmtMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return '–'
  const m = Math.round(min)
  const sign = m < 0 ? MINUS : ''
  const a = Math.abs(m)
  if (a < 60) return `${sign}${a} min`
  return `${sign}${Math.floor(a / 60)}:${pad2(a % 60)} h`
}

/** Signed minutes delta: `"+12 min"`, `"−41 min"`, `"±0 min"`. */
export function fmtDeltaMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return '–'
  const m = Math.round(min)
  if (m === 0) return '±0 min'
  const body = fmtMinutes(Math.abs(m))
  return m > 0 ? `+${body}` : `${MINUS}${body}`
}

/** Bare minutes number without unit, rounded: `"38"`; null -> `"–"`. */
export function fmtMinNumber(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return '–'
  return String(Math.round(min))
}

/** Wall clock `HH:MM:SS` (local time). */
export function fmtClock(t: TimeInput): string {
  const d = new Date(toMs(t))
  if (Number.isNaN(d.getTime())) return '--:--:--'
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/** Wall clock `HH:MM` (local time); null -> `"–"`. */
export function fmtTime(t: TimeInput | null | undefined): string {
  if (t === null || t === undefined) return '–'
  const d = new Date(toMs(t))
  if (Number.isNaN(d.getTime())) return '–'
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** Elapsed duration as `HH:MM:SS` (hours not capped, e.g. `"26:03:10"`). Negative -> prefixed with −. */
export function fmtElapsed(ms: number): string {
  if (!Number.isFinite(ms)) return '--:--:--'
  const sign = ms < 0 ? MINUS : ''
  const s = Math.floor(Math.abs(ms) / 1000)
  return `${sign}${pad2(Math.floor(s / 3600))}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`
}

/** Short elapsed `+HH:MM` (as on the LKW chip). */
export function fmtElapsedShort(ms: number): string {
  if (!Number.isFinite(ms)) return '--:--'
  const m = Math.floor(Math.abs(ms) / 60000)
  return `${ms < 0 ? MINUS : '+'}${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`
}

/** Countdown `MM:SS` / `H:MM:SS` until `target`; past targets show `00:00`. */
export function fmtCountdown(target: TimeInput, now: number = Date.now()): string {
  const ms = Math.max(0, toMs(target) - now)
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const body = `${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`
  return h > 0 ? `${h}:${body}` : body
}

/** Minutes between `t` and `now` (positive if `t` is in the past). NaN-safe -> null. */
export function minutesSince(t: TimeInput | null | undefined, now: number = Date.now()): number | null {
  if (t === null || t === undefined) return null
  const ms = toMs(t)
  return Number.isFinite(ms) ? (now - ms) / 60000 : null
}

/** Relative time: `"just now"`, `"3 min ago"`, `"in 5 min"`, `"2 h ago"`, `"1 d ago"`. */
export function fmtRelative(t: TimeInput | null | undefined, now: number = Date.now()): string {
  const diff = minutesSince(t, now)
  if (diff === null) return '–'
  const a = Math.abs(diff)
  let body: string
  if (a < 1) return 'just now'
  if (a < 60) body = `${Math.round(a)} min`
  else if (a < 48 * 60) body = `${Math.round(a / 60)} h`
  else body = `${Math.round(a / 1440)} d`
  return diff >= 0 ? `${body} ago` : `in ${body}`
}

/** Kilometres: `"12.4 km"` / `"124 km"`. */
export function fmtKm(km: number | null | undefined): string {
  if (km === null || km === undefined || !Number.isFinite(km)) return '–'
  return km < 100 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}

/** Shorten long strings in the middle (ciphertexts, digests): `"3f9a1c…e7d5"`. */
export function truncateMiddle(s: string, head = 10, tail = 6): string {
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`
}

/** `drip_and_ship` -> `"Drip-and-ship"`, `mothership` -> `"Mothership"`. */
export function fmtStrategy(key: string): string {
  if (key === 'drip_and_ship') return 'Drip-and-ship'
  if (key === 'mothership') return 'Mothership'
  return key.replace(/_/g, ' ')
}

/** The same two strategies in words anyone understands; shown next to the clinical term. */
export const STRATEGY_PLAIN: Record<string, string> = {
  drip_and_ship: 'Nearest stroke unit first',
  mothership: 'Direct to thrombectomy centre',
}

/** Human label for a `CaseStatus`. */
export function fmtStatus(status: string): string {
  return status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

// ---------- what the caller reported ----------

export const STROKE_SIGNS: { key: keyof StrokeSigns; label: string }[] = [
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
/** A stroke mimic hint from the triage extraction, in words. */
export const mimicLabel = (tag: string) => MIMIC_LABEL[tag] ?? tag.replace(/_/g, ' ')

// ---------- class names ----------

/** Join class names, skipping falsy values: `cx('a', cond && 'b')`. */
export function cx(...parts: (string | false | null | undefined | 0)[]): string {
  return parts.filter(Boolean).join(' ')
}
