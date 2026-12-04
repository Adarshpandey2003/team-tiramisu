// Dev-only stand-in for the LLM extractor: German keyword rules over "Leitstelle: …" / "Anrufer: …" lines.
// Good enough for the four scripted calls and simple typed notes; the real extractor is an LLM (PLAN.md §2).
import type { AskNextItem, ExtractResponse, StrokeSigns, TriageExtraction } from '../src/api/types.ts'

type Tri = boolean | null

const YES = /^(ja|jawohl|genau|doch)\b/
const NO = /^(nein|nee|nö)\b/
const ANTICOAGULANT = /(marcumar|eliquis|xarelto|lixiana|pradaxa|apixaban|rivaroxaban|edoxaban|dabigatran|phenprocoumon|falithrom)/
const STREET = /([A-ZÄÖÜ][\wäöüß-]*(?:straße|strasse|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee))\s+(\d+[a-z]?)/
const WORD_NUM: Record<string, number> = { einer: 1, eine: 1, ein: 1, zwei: 2, drei: 3, vier: 4 }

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
      const m = line.match(/^(Leitstelle|Anrufer|Anruferin)\s*:\s*(.*)$/i)
      const speaker = m && /^leitstelle$/i.test(m[1]) ? 'dispatcher' : 'caller'
      const raw = m ? m[2] : line
      return { speaker, raw, t: raw.toLowerCase() } as Turn
    })
}

function lkwFrom(t: string, now: Date): { at: Date; text: string } | null {
  const ago = (min: number, text: string) => ({ at: new Date(now.getTime() - min * 60_000), text })
  let m = t.match(/(?:vor|seit) (?:etwa |ungefähr |ca\. |rund )?(\d+) minuten/)
  if (m) return ago(Number(m[1]), m[0])
  m = t.match(/(?:vor|seit) (?:etwa |ungefähr |ca\. |rund )?(einer|1) halben stunde/)
  if (m) return ago(30, m[0])
  m = t.match(/(?:vor|seit) (?:etwa |ungefähr |ca\. |rund )?(einer|eine|zwei|drei|vier|\d) stunden?/)
  if (m) return ago((WORD_NUM[m[1]] ?? Number(m[1])) * 60, m[0])
  m = t.match(/um (\d{1,2})(?::(\d{2}))? uhr/)
  if (m) {
    const at = new Date(now)
    at.setHours(Number(m[1]), Number(m[2] ?? 0), 0, 0)
    if (/gestern/.test(t) || at > now) at.setDate(at.getDate() - 1)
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
    if (/(gesicht|mundwinkel)[^.]*(hängt|herunter|schief)/.test(t)) signs.face = true
    if (/gesicht ist (ganz )?normal|gesicht[^.]*nicht schief/.test(t)) signs.face = false
    if (/arm[^.]*(fällt|schlaff|nicht (mehr )?(heben|bewegen|halten))|hand ist taub|nicht mehr halten|seite nicht bewegen/.test(t))
      signs.arm = true
    if (/beide (arme )?gleich|arme[^.]*normal/.test(t)) signs.arm = false
    if (/bein[^.]*(knickt|schlaff|weg)|seite nicht bewegen/.test(t)) signs.leg = true
    if (/laufen kann|beine[^.]*normal/.test(t)) signs.leg = false
    if (/nicht (mehr )?(richtig )?sprechen|findet die worte nicht|verwaschen|redet wirr|verstehe? (sie|ihn) kaum|lallt|undeutlich/.test(t))
      signs.speech = true
    if (/spricht (ganz )?normal/.test(t)) signs.speech = false
    if (/schaut[^.]*nur nach (links|rechts)|blick[^.]*(zur seite|nach (links|rechts))/.test(t)) signs.gaze = true
    if (/sieht (nichts|doppelt|schlecht)|sehstörung|verschwommen/.test(t)) signs.vision = true
    if (/bemerkt[^.]*nicht|als wäre (der|die|das) nicht da|ignoriert/.test(t)) signs.neglect = true

    const yes = YES.test(t)
    const no = NO.test(t)
    if (yes || no) {
      // "Kann sie …?" asks for an ability: "ja" means normal. "Hängt …?" asks for a sign: "ja" means positive.
      const sign = /\b(kann|können)\b/.test(lastQ) ? no : yes
      if (/mundwinkel|gesicht|lächel/.test(lastQ)) signs.face = sign
      if (/\barme?\b|hochheben/.test(lastQ)) signs.arm = sign
      if (/bein|laufen|aufstehen/.test(lastQ)) signs.leg = sign
      if (/sprechen|sprache|nachsprechen/.test(lastQ)) signs.speech = sign
      if (/blutverdünner|gerinnung/.test(lastQ)) anticoagulants = yes
      if (/diabetik|zucker/.test(lastQ) && yes) mimics.add('hypoglycaemia')
      if (/krampf/.test(lastQ) && yes) mimics.add('seizure')
    }
    if (ANTICOAGULANT.test(t) && !no) anticoagulants = true
    if (/keine blutverdünner|nimmt keine/.test(t)) anticoagulants = false

    const ageMatch = t.match(/(\d{2,3})\s*jahre/) ?? t.match(/\b(?:ist|wird)\s+(\d{2,3})\b/)
    if (ageMatch && Number(ageMatch[1]) >= 18 && Number(ageMatch[1]) <= 110) age = Number(ageMatch[1])

    if (/aufwachen|aufgewacht/.test(t)) {
      wakeUp = true
      witnessed = false
    }
    const l = lkwFrom(t, now)
    if (l) lkw = l
    if (wakeUp !== true && /saßen|beim frühstück|fing es[^.]*an|ganz plötzlich|auf einmal/.test(t)) witnessed = true

    if (/diabetiker(in)? und|insulin|verschwitzt|zittert/.test(t)) mimics.add('hypoglycaemia')
    if (/krampfanfall gehabt|hat gekrampft/.test(t)) mimics.add('seizure')
    if (/migräne/.test(t)) mimics.add('migraine')
    if (/gestürzt|kopf angeschlagen/.test(t)) mimics.add('head_trauma')
    if (/getrunken|alkohol/.test(t)) mimics.add('intoxication')

    if (!location) {
      const s = turn.raw.match(STREET)
      if (s) {
        const before = turn.raw.slice(0, s.index).match(/([A-ZÄÖÜ][\wäöüß-]+(?: \(Saale\))?)\s*,\s*$/)
        const after = turn.raw.slice((s.index ?? 0) + s[0].length).match(/^\s*,\s*([A-ZÄÖÜ][\wäöüß-]+(?: \(Saale\))?)/)
        const city = before?.[1] ?? after?.[1]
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
    suggested_next_question: null,
  }

  const ask: AskNextItem[] = []
  const add = (field: string, question_de: string, priority: number) => ask.push({ field, question_de, priority })
  if (!location) add('location', 'Wo genau ist der Notfallort? Straße, Hausnummer, Ort.', 1)
  if (!lkw) add('last_known_well', 'Wann war die Person zuletzt ganz normal?', 1)
  if (signs.face == null) add('face', 'Hängt ein Mundwinkel herunter, wenn die Person lächelt?', 2)
  if (signs.arm == null) add('arm', 'Kann die Person beide Arme hochheben und oben halten?', 2)
  if (signs.speech == null) add('speech', 'Kann die Person einen einfachen Satz nachsprechen?', 2)
  if (mimics.has('hypoglycaemia')) add('glucose', 'Können Sie den Blutzucker messen?', 2)
  if (anticoagulants == null) add('anticoagulants', 'Nimmt die Person Blutverdünner, zum Beispiel Marcumar oder Eliquis?', 3)
  if (age == null) add('age', 'Wie alt ist die Person?', 3)
  ask.sort((a, b) => a.priority - b.priority)
  extraction.suggested_next_question = ask[0]?.question_de ?? null

  return {
    extraction,
    lkw_iso: lkw ? lkw.at.toISOString() : null,
    ask_next: ask,
    fast_positive: signs.face === true || signs.arm === true || signs.speech === true,
    provider: 'mock',
    model: 'rules-de (mock)',
    is_local: true,
    latency_ms: Date.now() - started,
  }
}
