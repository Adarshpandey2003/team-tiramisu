import { describe, expect, it } from 'vitest'
import type { Case } from '../api/types'
import {
  caseTimelineStep,
  cx,
  fmtClock,
  fmtCountdown,
  fmtDeltaMinutes,
  fmtElapsed,
  fmtElapsedShort,
  fmtKm,
  fmtMinNumber,
  fmtMinutes,
  fmtRelative,
  fmtStatus,
  fmtStrategy,
  fmtTime,
  minutesSince,
  toMs,
  truncateMiddle,
} from './format'

const MINUS = '−'

describe('toMs', () => {
  it('accepts Date, epoch ms and ISO strings', () => {
    expect(toMs(new Date(1_000))).toBe(1_000)
    expect(toMs(42)).toBe(42)
    expect(toMs('1970-01-01T00:00:01Z')).toBe(1_000)
    expect(toMs('not a date')).toBeNaN()
  })
})

describe('fmtMinutes', () => {
  it('formats minutes below one hour', () => {
    expect(fmtMinutes(38)).toBe('38 min')
    expect(fmtMinutes(0)).toBe('0 min')
    expect(fmtMinutes(37.6)).toBe('38 min')
  })
  it('switches to h:mm from 60 min (after rounding)', () => {
    expect(fmtMinutes(72)).toBe('1:12 h')
    expect(fmtMinutes(59.6)).toBe('1:00 h')
    expect(fmtMinutes(244.4)).toBe('4:04 h')
  })
  it('uses a typographic minus for negatives', () => {
    expect(fmtMinutes(-5)).toBe(`${MINUS}5 min`)
    expect(fmtMinutes(-90)).toBe(`${MINUS}1:30 h`)
  })
  it('renders a dash for missing values', () => {
    expect(fmtMinutes(null)).toBe('–')
    expect(fmtMinutes(undefined)).toBe('–')
    expect(fmtMinutes(Number.NaN)).toBe('–')
    expect(fmtMinutes(Number.POSITIVE_INFINITY)).toBe('–')
  })
})

describe('fmtDeltaMinutes', () => {
  it('signs deltas', () => {
    expect(fmtDeltaMinutes(12)).toBe('+12 min')
    expect(fmtDeltaMinutes(-41)).toBe(`${MINUS}41 min`)
    expect(fmtDeltaMinutes(101.7)).toBe('+1:42 h')
    expect(fmtDeltaMinutes(-28.1)).toBe(`${MINUS}28 min`)
  })
  it('shows ±0 when the rounded delta is zero', () => {
    expect(fmtDeltaMinutes(0)).toBe('±0 min')
    expect(fmtDeltaMinutes(0.4)).toBe('±0 min')
    expect(fmtDeltaMinutes(-0.4)).toBe('±0 min')
  })
  it('renders a dash for missing values', () => {
    expect(fmtDeltaMinutes(null)).toBe('–')
    expect(fmtDeltaMinutes(Number.NaN)).toBe('–')
  })
})

describe('fmtMinNumber', () => {
  it('rounds without unit', () => {
    expect(fmtMinNumber(37.6)).toBe('38')
    expect(fmtMinNumber(-2.2)).toBe('-2')
    expect(fmtMinNumber(null)).toBe('–')
  })
})

describe('clock formatting (local time)', () => {
  const t = new Date(2026, 11, 4, 9, 5, 7)

  it('fmtClock gives HH:MM:SS', () => {
    expect(fmtClock(t)).toBe('09:05:07')
    expect(fmtClock(t.getTime())).toBe('09:05:07')
    expect(fmtClock('garbage')).toBe('--:--:--')
  })
  it('fmtTime gives HH:MM', () => {
    expect(fmtTime(t)).toBe('09:05')
    expect(fmtTime(t.toISOString())).toBe('09:05')
    expect(fmtTime(null)).toBe('–')
    expect(fmtTime(undefined)).toBe('–')
    expect(fmtTime('garbage')).toBe('–')
  })
})

describe('fmtElapsed / fmtElapsedShort', () => {
  it('does not cap hours', () => {
    expect(fmtElapsed((26 * 3600 + 3 * 60 + 10) * 1000)).toBe('26:03:10')
    expect(fmtElapsed(0)).toBe('00:00:00')
    expect(fmtElapsed(999)).toBe('00:00:00')
  })
  it('prefixes negatives and guards non-finite', () => {
    expect(fmtElapsed(-61_000)).toBe(`${MINUS}00:01:01`)
    expect(fmtElapsed(Number.NaN)).toBe('--:--:--')
  })
  it('short form is +HH:MM', () => {
    expect(fmtElapsedShort(3_723_000)).toBe('+01:02')
    expect(fmtElapsedShort(0)).toBe('+00:00')
    expect(fmtElapsedShort(-60_000)).toBe(`${MINUS}00:01`)
    expect(fmtElapsedShort(Number.POSITIVE_INFINITY)).toBe('--:--')
  })
})

describe('fmtCountdown', () => {
  const now = Date.UTC(2026, 11, 4, 10, 0, 0)
  it('counts down MM:SS below one hour', () => {
    expect(fmtCountdown(now + 125_000, now)).toBe('02:05')
    expect(fmtCountdown(new Date(now + 59 * 60_000 + 59_000), now)).toBe('59:59')
  })
  it('adds hours above one hour', () => {
    expect(fmtCountdown(now + 3_725_000, now)).toBe('1:02:05')
  })
  it('clamps past targets to 00:00', () => {
    expect(fmtCountdown(now - 10_000, now)).toBe('00:00')
  })
})

describe('minutesSince / fmtRelative', () => {
  const now = Date.UTC(2026, 11, 4, 10, 0, 0)
  const ago = (min: number) => new Date(now - min * 60_000).toISOString()

  it('minutesSince is positive for the past and null-safe', () => {
    expect(minutesSince(ago(15), now)).toBeCloseTo(15)
    expect(minutesSince(now + 60_000, now)).toBeCloseTo(-1)
    expect(minutesSince(null, now)).toBeNull()
    expect(minutesSince('garbage', now)).toBeNull()
  })
  it('fmtRelative picks a unit', () => {
    expect(fmtRelative(ago(0.5), now)).toBe('just now')
    expect(fmtRelative(ago(3), now)).toBe('3 min ago')
    expect(fmtRelative(now + 5 * 60_000, now)).toBe('in 5 min')
    expect(fmtRelative(ago(120), now)).toBe('2 h ago')
    expect(fmtRelative(ago(3 * 1440), now)).toBe('3 d ago')
    expect(fmtRelative(null, now)).toBe('–')
  })
})

describe('fmtKm', () => {
  it('keeps one decimal below 100 km', () => {
    expect(fmtKm(12.44)).toBe('12.4 km')
    expect(fmtKm(124.4)).toBe('124 km')
    expect(fmtKm(null)).toBe('–')
  })
})

describe('truncateMiddle', () => {
  it('leaves short strings alone', () => {
    expect(truncateMiddle('abc')).toBe('abc')
    expect(truncateMiddle('a'.repeat(17))).toBe('a'.repeat(17)) // head 10 + tail 6 + 1
  })
  it('keeps head and tail of long strings', () => {
    const s = '0123456789abcdefghijklmnopqrstuvwxyz'
    expect(truncateMiddle(s)).toBe('0123456789…uvwxyz')
    expect(truncateMiddle(s, 3, 2)).toBe('012…yz')
  })
})

describe('labels', () => {
  it('fmtStrategy', () => {
    expect(fmtStrategy('drip_and_ship')).toBe('Drip-and-ship')
    expect(fmtStrategy('mothership')).toBe('Mothership')
    expect(fmtStrategy('some_other_key')).toBe('some other key')
  })
  it('fmtStatus', () => {
    expect(fmtStatus('on_scene')).toBe('On scene')
    expect(fmtStatus('new')).toBe('New')
  })
  it('cx skips falsy parts', () => {
    expect(cx('a', false, null, undefined, 0, 'b', '')).toBe('a b')
  })
})

describe('caseTimelineStep', () => {
  type Stamps = Case['timestamps']
  const base: Stamps = {
    call: '2026-12-04T10:00:00Z',
    dispatched: null,
    on_scene: null,
    prealert: null,
    arrived: null,
    needle: null,
    groin: null,
  }
  const step = (t: Partial<Stamps>, race: number | null = null) =>
    caseTimelineStep({ timestamps: { ...base, ...t }, race_score: race })

  it('follows the furthest recorded event', () => {
    expect(step({})).toBe('call')
    expect(step({ dispatched: '2026-12-04T10:01:00Z' })).toBe('call')
    expect(step({ on_scene: '2026-12-04T10:12:00Z' })).toBe('on_scene')
    expect(step({ on_scene: '2026-12-04T10:12:00Z' }, 7)).toBe('routing')
    expect(step({ prealert: '2026-12-04T10:20:00Z' })).toBe('routing')
    expect(step({ prealert: '2026-12-04T10:20:00Z', arrived: '2026-12-04T11:00:00Z' })).toBe('door')
    expect(step({ arrived: '2026-12-04T11:00:00Z', needle: '2026-12-04T11:30:00Z' })).toBe('treatment')
    expect(step({ groin: '2026-12-04T12:00:00Z' })).toBe('treatment')
  })
  it('a RACE score of 0 still counts as assessed', () => {
    expect(step({}, 0)).toBe('routing')
  })
})
