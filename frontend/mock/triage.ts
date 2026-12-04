// Dev-only stand-in for the LLM extractor: English keyword rules over "Dispatcher: …" / "Caller: …" lines.
// Good enough for the four scripted calls and simple typed notes; the real extractor is an LLM (PLAN.md §2).
import type { AskNextItem, ExtractResponse, StrokeSigns, TriageExtraction } from '../src/api/types.ts'

type Tri = boolean | null

const YES = /^(yes|yeah|yep|exactly|right)\b/
const NO = /^(no|nope)\b/
const ANTICOAGULANT =
  /(warfarin|marcumar|eliquis|xarelto|lixiana|pradaxa|apixaban|rivaroxaban|edoxaban|dabigatran|phenprocoumon|falithrom)/
const STREET = /([A-ZÄÖÜ][\wäöüß-]*(?:straße|strasse|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee))\s+(\d+[a-z]?)/
const TOWN = '([A-ZÄÖÜ][\\wäöüß-]+(?: \\((?:Saale|Elbe|Harz)\\))?)'
const FLOOR = /^(ground|first|second|third|fourth)$/i
const WORD_NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 }

interface Turn {
  speaker: 'dispatcher' | 'caller'
  raw: string
  t: string
}

function turns(transcript: string): Turn[] {
  return transcript
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(Dispatcher|Dispatch|Caller)\s*:\s*(.*)$/i)
      const speaker = m && /^dispatch/i.test(m[1]) ? 'dispatcher' : 'caller'
      const raw = m ? m[2] : line
      return { speaker, raw, t: raw.toLowerCase() } as Turn
    })
}

function lkwFrom(t: string, now: Date): { at: Date; text: string } | null {
  const ago = (min: number, text: string) => ({ at: new Date(now.getTime() - min * 60_000), text })
  let m = t.match(/(?:about |around |roughly )?(\d+) minutes ago/)
  if (m) return ago(Number(m[1]), m[0])
  m = t.match(/(?:about |around )?half an hour ago/)
  if (m) return ago(30, m[0])
  m = t.match(/(?:for )?(?:about |around )?(a|an|one|two|three|four|\d) hours?(?: ago)?/)
  if (m && (/ago/.test(m[0]) || /^for /.test(m[0]))) return ago((WORD_NUM[m[1]] ?? Number(m[1])) * 60, m[0])
  m = t.match(/at (\d{1,2})(?::(\d{2}))?\s*(am|pm)?( last night)?/)
  if (m) {
    const at = new Date(now)
    let h = Number(m[1])
    if (m[3] === 'pm' || ((m[4] || /last night/.test(t)) && h < 12)) h = (h % 12) + 12
    at.setHours(h, Number(m[2] ?? 0), 0, 0)
    if (/yesterday|last night/.test(t) || at > now) at.setDate(at.getDate() - 1)
    return { at, text: m[0] }
  }
  return null
}

export function extractTriage(transcript: string, nowIso?: string | null): ExtractResponse {
  const started = Date.now()
  const now = nowIso ? new Date(nowIso) : new Date()
  const signs: StrokeSigns = { face: null, arm: null, leg: null, speech: null, gaze: null, vision: null, neglect: null }
  let age: number | null = null
  let anticoagulants: Tri = null
  let lkw: { at: Date; text: string } | null = null
  let wakeUp: Tri = null
  let witnessed: Tri = null
  let location: string | null = null
  const mimics = new Set<string>()

  let lastQ = ''
  for (const turn of turns(transcript)) {
    if (turn.speaker === 'dispatcher') {
      lastQ = turn.t
      continue
    }
    const t = turn.t
    if (/(face|mouth)[^.]*(droop|hang|crooked)/.test(t)) signs.face = true
    if (/face (looks |is )?(completely )?normal|face[^.]*not (droop|crooked)/.test(t)) signs.face = false
    if (/arm[^.]*(falls|limp|can't (lift|move|hold))|hand is numb|can't hold|can't move (his|her) (left|right) side/.test(t))
      signs.arm = true
    if (/both (arms )?the same|arms[^.]*normal/.test(t)) signs.arm = false
    if (/leg[^.]*(gives way|limp|buckles)|can't move (his|her) (left|right) side/.test(t)) signs.leg = true
    if (/can walk|legs[^.]*normal/.test(t)) signs.leg = false
    if (/can't speak|cannot speak|can't find (his|her) words|slurred|talking nonsense|barely understand|mumbl/.test(t))
      signs.speech = true
    if (/speaks? (completely )?normal/.test(t)) signs.speech = false
    if (/look(s|ing)?[^.]*to the (left|right)|eyes[^.]*to one side/.test(t)) signs.gaze = true
    if (/can't see|double vision|blurr/.test(t)) signs.vision = true
    if (/doesn't notice|as if it (were|was)n't there|ignores/.test(t)) signs.neglect = true

    const yes = YES.test(t)
    const no = NO.test(t)
    if (yes || no) {
      // "Can she …?" asks for an ability: "yes" means normal. "Is … drooping?" asks for a sign: "yes" means positive.
      const sign = /\b(can|could)\b/.test(lastQ) ? no : yes
      if (/mouth|face|smile/.test(lastQ)) signs.face = sign
      if (/\barms?\b|lift/.test(lastQ)) signs.arm = sign
      if (/\blegs?\b|walk|stand/.test(lastQ)) signs.leg = sign
      if (/speak|speech|repeat/.test(lastQ)) signs.speech = sign
      if (/blood thinner|anticoagul/.test(lastQ)) anticoagulants = yes
      if (/diabet|sugar/.test(lastQ) && yes) mimics.add('hypoglycaemia')
      if (/seizure/.test(lastQ) && yes) mimics.add('seizure')
    }
    if (ANTICOAGULANT.test(t) && !no) anticoagulants = true
    if (/no blood thinners|doesn't take (any )?blood thinners|only tablets for (his|her) blood pressure/.test(t)) anticoagulants = false

    const ageMatch = t.match(/(\d{2,3})\s*years? old/) ?? t.match(/\b(?:is|turns)\s+(\d{2,3})\b/)
    if (ageMatch && Number(ageMatch[1]) >= 18 && Number(ageMatch[1]) <= 110) age = Number(ageMatch[1])

    if (/woke up|waking up/.test(t)) {
      wakeUp = true
      witnessed = false
    }
    const l = lkwFrom(t, now)
    if (l) lkw = l
    if (wakeUp !== true && /sitting at the table|having (coffee|breakfast|lunch)|suddenly started|very suddenly|all of a sudden/.test(t))
      witnessed = true

    if (/diabetic|insulin|sweaty|shaking/.test(t)) mimics.add('hypoglycaemia')
    if (/had a seizure|was fitting/.test(t)) mimics.add('seizure')
    if (/migraine/.test(t)) mimics.add('migraine')
    if (/\bfell\b|hit (his|her) head/.test(t)) mimics.add('head_trauma')
    if (/drunk|alcohol/.test(t)) mimics.add('intoxication')

    if (!location) {
      const s = turn.raw.match(STREET)
      if (s) {
        const before = turn.raw.slice(0, s.index).match(new RegExp(`${TOWN}\\s*,\\s*$`))
        const after = turn.raw.slice((s.index ?? 0) + s[0].length).match(new RegExp(`^\\s*,\\s*${TOWN}`))
        const city = [before?.[1], after?.[1]].find((c) => c && !FLOOR.test(c))
        location = city ? `${s[1]} ${s[2]}, ${city}` : `${s[1]} ${s[2]}`
      }
    }
  }

  const extraction: TriageExtraction = {
    stroke_signs: signs,
    last_known_well: lkw?.text ?? null,
    onset_witnessed: witnessed,
    wake_up_stroke: wakeUp,
    age,
    anticoagulants,
    stroke_mimic_hints: [...mimics],
    location_text: location,
    // The real LLM corrects the STT spelling to the German address; the mock text already is one.
    location_query: location,
    suggested_next_question: null,
  }

  const ask: AskNextItem[] = []
  const add = (field: string, question: string, priority: number) => ask.push({ field, question, priority })
  if (!location) add('location', 'Where exactly is the emergency? Street, house number, town.', 1)
  if (!lkw) add('last_known_well', 'When was the person last completely normal?', 1)
  if (signs.face == null) add('face', 'Does one corner of the mouth droop when the person smiles?', 2)
  if (signs.arm == null) add('arm', 'Can the person lift both arms and hold them up?', 2)
  if (signs.speech == null) add('speech', 'Can the person repeat a simple sentence?', 2)
  if (mimics.has('hypoglycaemia')) add('glucose', 'Can you measure the blood sugar?', 2)
  if (anticoagulants == null) add('anticoagulants', 'Does the person take blood thinners, for example warfarin or Eliquis?', 3)
  if (age == null) add('age', 'How old is the person?', 3)
  ask.sort((a, b) => a.priority - b.priority)
  extraction.suggested_next_question = ask[0]?.question ?? null

  return {
    extraction,
    lkw_iso: lkw ? lkw.at.toISOString() : null,
    ask_next: ask,
    fast_positive: signs.face === true || signs.arm === true || signs.speech === true,
    provider: 'mock',
    model: 'rules-en (mock)',
    is_local: true,
    latency_ms: Date.now() - started,
  }
}
