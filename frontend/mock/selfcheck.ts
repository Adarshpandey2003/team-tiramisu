// Self-check for the mock rules: `node mock/selfcheck.ts` (Node 22.18+ strips the types).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Case } from '../src/api/types.ts'
import { assistantReply, intentOf } from './assistant.ts'
import { decide, regionGrid } from './engine.ts'
import { extractTriage } from './triage.ts'

const NOW = '2026-12-04T14:00:00.000Z'
const label = { dispatcher: 'Leitstelle', caller: 'Anrufer' } as const

function script(file: string) {
  const raw = JSON.parse(readFileSync(new URL(`../src/stt/scripts/${file}`, import.meta.url), 'utf8'))
  return raw.segments.map((s: { speaker: 'dispatcher' | 'caller'; text: string }) => `${label[s.speaker]}: ${s.text}`).join('\n')
}

const saw = extractTriage(script('01-salzwedel-lvo.json'), NOW)
assert.equal(saw.extraction.location_text, 'Altperverstraße 14, Salzwedel')
assert.deepEqual(
  [saw.extraction.stroke_signs.face, saw.extraction.stroke_signs.arm, saw.extraction.stroke_signs.leg, saw.extraction.stroke_signs.speech, saw.extraction.stroke_signs.gaze],
  [true, true, true, true, true],
)
assert.equal(saw.extraction.age, 78)
assert.equal(saw.extraction.anticoagulants, false)
assert.equal(saw.lkw_iso, '2026-12-04T13:20:00.000Z')
assert.deepEqual(saw.extraction.stroke_mimic_hints, [])
assert.equal(saw.fast_positive, true)

const harz = extractTriage(script('02-harz-wernigerode.json'), NOW)
assert.equal(harz.extraction.location_text, 'Friedrichstraße 48, Wernigerode')
assert.equal(harz.extraction.stroke_signs.face, false)
assert.equal(harz.extraction.stroke_signs.arm, true)
assert.equal(harz.extraction.stroke_signs.leg, false)
assert.equal(harz.extraction.anticoagulants, true)
assert.equal(harz.extraction.age, 66)
assert.equal(harz.lkw_iso, '2026-12-04T13:00:00.000Z')

const md = extractTriage(script('03-magdeburg-hypoglycaemia.json'), NOW)
assert.deepEqual(md.extraction.stroke_mimic_hints, ['hypoglycaemia'])
assert.equal(md.extraction.stroke_signs.arm, false)
assert.equal(md.ask_next.some((a) => a.field === 'glucose'), true)

const halle = extractTriage(script('04-halle-wake-up.json'), NOW)
assert.equal(halle.extraction.wake_up_stroke, true)
assert.equal(halle.extraction.onset_witnessed, false)
assert.equal(halle.extraction.stroke_signs.neglect, true)
assert.equal(halle.extraction.anticoagulants, true)
assert.equal(halle.extraction.location_text, 'Reilstraße 5, Halle')

const empty = extractTriage('', NOW)
assert.equal(empty.ask_next[0].field, 'location')

// Routing rule (PLAN.md §3): RACE < 5 → drip-and-ship; anticoagulated LVO → mothership.
assert.equal(decide({ lat: 52.8545, lng: 11.1596, race: 3, lkw_minutes_ago: 40 }).recommended, 'drip_and_ship')
const anti = decide({ lat: 51.8331, lng: 10.7902, race: 6, lkw_minutes_ago: 60, anticoagulants: true })
assert.equal(anti.recommended, 'mothership')
assert.equal(anti.lysis_possible, false)
assert.equal(decide({ lat: 52.0189, lng: 11.7372, race: 6 }).recommended_hospital_id, 'UKMD')

const grid = regionGrid(7, 60, false)
assert.ok(grid.features.length > 300, `grid has ${grid.features.length} cells`)

// The case assistant: intents, the clock, the thresholds and the handover, from one synthetic case.
assert.equal(intentOf('Which blood pressure is too high for lysis?'), 'pressure')
assert.equal(intentOf('What should I tell the hospital?'), 'handover')
assert.equal(intentOf('Why this hospital?'), 'hospital')
assert.equal(intentOf('Is thrombolysis still possible?'), 'lysis')
const lkw = new Date(Date.parse(NOW) - 50 * 60_000).toISOString()
const decision = decide({ lat: 52.85, lng: 11.15, race: 6, lkw_minutes_ago: 50, anticoagulants: false, phase: 'scene' })
const kase = {
  id: 'TIB-TEST01', status: 'on_scene', location: { lat: 52.85, lng: 11.15 }, address_text: null, callback_number: null,
  extraction: saw.extraction, lkw_iso: lkw, anticoagulants: false, age: 78, race_items: null, race_score: 6, unit_id: 'RTW-SAW-1',
  decision, target_hospital_id: null,
  timestamps: { call: NOW, dispatched: NOW, on_scene: NOW, prealert: null, arrived: null, needle: null, groin: null },
} satisfies Case
const ask = (q: string, vitals = {}) => assistantReply(kase, [{ role: 'user', content: q }], vitals, Date.parse(NOW))
assert.match(ask('Is thrombolysis still possible?').reply, /3:40 h left/)
assert.match(ask('Is the blood pressure ok?', { sys: 190, dia: 100 }).reply, /above 185\/110/)
const handover = ask('What should I tell the hospital?', { sugar: 112 })
assert.match(handover.reply, /RACE 6, occlusion suspected/)
assert.match(handover.reply, /sugar 112 mg\/dL/)
assert.ok(!handover.suggestions.includes('What should I tell the hospital?'), 'no follow-up repeats the question')
assert.match(ask('hello').reply, /explain/)

console.log(`mock selfcheck ok: 4 scripts, routing rules, ${grid.features.length} grid cells, assistant answers`)
