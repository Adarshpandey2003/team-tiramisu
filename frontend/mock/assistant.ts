// The case assistant in the mock (POST /api/cases/{id}/assistant). The real backend asks the configured LLM, with the
// case as context; these rules answer the questions a crew asks first, from the same case facts and the app's demo
// thresholds. Like the real one, it explains the routing and never changes it. Synthetic data only; nothing is logged.
import type { AssistantTurn, Case, VitalSigns } from '../src/api/types.ts'
import { fmtMinutes, fmtTime, STROKE_SIGNS } from '../src/lib/format.ts'
import { HOSPITALS } from './data.ts'
import { C } from './engine.ts'

type Intent = 'handover' | 'pressure' | 'sugar' | 'thinners' | 'race' | 'lysis' | 'hospital' | 'help'

// First match wins: "Which blood pressure is too high for lysis?" is about pressure, "What should I tell the hospital?" a handover.
const INTENTS: [Intent, RegExp][] = [
  ['handover', /\btell\b|what (do|should) i say|phone|pre-?alert|hand ?over|report|summar|übergabe|voranmeld/i],
  ['pressure', /pressure|\bbp\b|\brr\b|hypertens|systol|diastol/i],
  ['sugar', /sugar|glucose|\bbz\b|hypogly/i],
  ['thinners', /thinner|anticoag|\bdoac|apixaban|rivaroxaban|edoxaban|dabigatran|marcumar|warfarin|heparin/i],
  ['race', /\brace\b|score|occlusion|\blvo\b/i],
  ['lysis', /lysis|thromboly|alteplase|tenecteplase|window|too late|time left/i],
  ['hospital', /hospital|clinic|why (this|here|there)|where|thrombectomy|stroke unit|transfer/i],
]

const NEXT: Record<Intent, string[]> = {
  lysis: ['Which blood pressure is too high for lysis?', 'Why this hospital?', 'What should I tell the hospital?'],
  hospital: ['Is thrombolysis still possible?', 'What should I tell the hospital?', 'What does the RACE score mean here?'],
  handover: ['Is thrombolysis still possible?', 'Why this hospital?'],
  pressure: ['Is thrombolysis still possible?', 'What should I tell the hospital?'],
  sugar: ['Which blood pressure is too high for lysis?', 'What should I tell the hospital?'],
  thinners: ['Is thrombolysis still possible?', 'Why this hospital?'],
  race: ['Why this hospital?', 'Is thrombolysis still possible?'],
  help: ['Is thrombolysis still possible?', 'Why this hospital?', 'What should I tell the hospital?'],
}

const MIN = 60_000
const ESCALATE = { sys: 220, dia: 120 }
const LYSIS_MAX = { sys: 185, dia: 110 }

export const intentOf = (q: string): Intent => INTENTS.find(([, re]) => re.test(q))?.[0] ?? 'help'

function pressureLine(v: VitalSigns): string | null {
  if (v.sys === undefined || v.dia === undefined) return null
  const bp = `${v.sys}/${v.dia} mmHg`
  if (v.sys > ESCALATE.sys || v.dia > ESCALATE.dia) return `Measured **${bp}**: above ${ESCALATE.sys}/${ESCALATE.dia}. Lower it, carefully, as your protocol says.`
  if (v.sys > LYSIS_MAX.sys || v.dia > LYSIS_MAX.dia) return `Measured **${bp}**: above ${LYSIS_MAX.sys}/${LYSIS_MAX.dia}. Thrombolysis cannot start until it is lower.`
  return `Measured **${bp}**: low enough for thrombolysis.`
}

function sugarLine(v: VitalSigns): string | null {
  if (v.sugar === undefined) return null
  if (v.sugar < 60) return `Blood sugar **${v.sugar} mg/dL** is low: treat it first. Low sugar can look like a stroke.`
  if (v.sugar > 400) return `Blood sugar **${v.sugar} mg/dL** is very high: that can look like a stroke too.`
  return `Blood sugar **${v.sugar} mg/dL** is in range.`
}

/** The answer to the last question in `messages`, with up to two follow-ups the crew has not asked yet. */
export function assistantReply(c: Case, messages: AssistantTurn[], vitals: VitalSigns, now = Date.now()): { reply: string; suggestions: string[] } {
  const question = messages.at(-1)?.content ?? ''
  const intent = intentOf(question)
  // Where the crew is heading, as on the map: the pre-alerted hospital, else the current recommendation.
  const targetId = c.prealert_hospital_id ?? c.target_hospital_id ?? c.decision?.recommended_hospital_id ?? null
  const nameOf = (id: string) => HOSPITALS.find((h) => h.id === id)?.name ?? id
  const target = targetId && nameOf(targetId)
  const lkwMs = c.lkw_iso ? Date.parse(c.lkw_iso) : NaN
  const elapsed = Number.isFinite(lkwMs) ? (now - lkwMs) / MIN : null
  const lvo = c.race_score !== null && c.race_score >= 5
  const lines: (string | null)[] = []

  if (intent === 'lysis') {
    if (elapsed === null) {
      lines.push(
        '**Unknown: last known well is not recorded.** The window cannot be counted without it.',
        'Ask when the patient was last seen well. For a stroke noticed on waking, that is when they went to sleep. Enter it on the case page.',
      )
    } else if (elapsed > C.lysisWindowMin) {
      lines.push(
        `**Not by the clock.** Last known well was ${fmtMinutes(elapsed)} ago, past the ${fmtMinutes(C.lysisWindowMin)} window.`,
        lvo
          ? `RACE ${c.race_score} suggests an occlusion: thrombectomy can still help up to 24 h after onset, so the destination still matters.`
          : 'Thrombectomy can still help up to 24 h after onset when an occlusion is suspected. Score RACE if you have not.',
      )
    } else {
      lines.push(
        `**Yes, by the clock: ${fmtMinutes(C.lysisWindowMin - elapsed)} left** in the ${fmtMinutes(C.lysisWindowMin)} window. Last known well was ${fmtMinutes(elapsed)} ago.`,
        c.anticoagulants === true
          ? '**But the caller reported blood thinners.** That usually rules thrombolysis out; the hospital decides once it knows the drug and the last dose.'
          : c.anticoagulants === null
            ? 'Blood thinners are unknown. Ask: they can rule thrombolysis out.'
            : null,
        pressureLine(vitals) ?? `Blood pressure must be below ${LYSIS_MAX.sys}/${LYSIS_MAX.dia} mmHg before it starts.`,
        sugarLine(vitals),
        'The hospital decides after imaging.',
      )
    }
  } else if (intent === 'hospital') {
    if (!c.decision || !target) {
      lines.push('There is no routing decision yet. It comes with the dispatch and updates once RACE is scored.')
    } else {
      const strategy = c.decision.strategies.find((s) => s.key === c.decision?.recommended)
      const chosen = c.decision.recommended_hospital_id
      lines.push(`**${nameOf(chosen)}**${strategy ? `: ${strategy.label.toLowerCase()}` : ''}. The routing rules chose it because:`)
      lines.push(c.decision.explanation.map((e) => `- ${e}`).join('\n'))
      if (targetId !== chosen) lines.push(`The pre-alert went to **${target}**. To reroute it, send it again on the case page.`)
      lines.push('The decision is the routing engine’s, not mine. It updates when RACE or the time changes.')
    }
  } else if (intent === 'handover') {
    const signs = STROKE_SIGNS.filter((s) => c.extraction?.stroke_signs[s.key] === true).map((s) => s.label.toLowerCase())
    const taken = [
      vitals.sys !== undefined && vitals.dia !== undefined ? `BP ${vitals.sys}/${vitals.dia}` : null,
      vitals.sugar !== undefined ? `sugar ${vitals.sugar} mg/dL` : null,
      vitals.spo2 !== undefined ? `SpO₂ ${vitals.spo2} %` : null,
    ].filter(Boolean)
    lines.push(
      `**For ${target ?? 'the hospital'}**, in this order:`,
      [
        `- Case ${c.id}, ${c.age === null ? 'age unknown' : `${c.age} years`}, blood thinners: ${c.anticoagulants === null ? 'unknown' : c.anticoagulants ? 'yes' : 'no'}`,
        `- Last known well ${elapsed === null ? 'unknown' : `${fmtTime(lkwMs)}, ${fmtMinutes(elapsed)} ago`}`,
        `- ${c.race_score === null ? 'RACE not scored' : `RACE ${c.race_score}${lvo ? ', occlusion suspected' : ''}`}`,
        signs.length ? `- Signs: ${signs.join(', ')}` : null,
        `- Vitals: ${taken.length ? taken.join(', ') : 'not taken yet'}`,
      ]
        .filter(Boolean)
        .join('\n'),
      'The sealed pre-alert does not carry vitals yet: say them on the phone.',
    )
  } else if (intent === 'pressure') {
    lines.push(
      `**Above ${LYSIS_MAX.sys}/${LYSIS_MAX.dia} mmHg** thrombolysis cannot start until it is lower. **Above ${ESCALATE.sys}/${ESCALATE.dia}**, lower it, carefully, as your protocol says.`,
      pressureLine(vitals) ?? 'No blood pressure on this tablet yet. Enter it under Vitals and ask again.',
    )
  } else if (intent === 'sugar') {
    lines.push(
      'Check it early: **below 60 mg/dL**, treat it first, because low sugar can look like a stroke. **Above 400**, it can mimic one too.',
      sugarLine(vitals) ?? 'No blood sugar on this tablet yet. Enter it under Vitals and ask again.',
    )
  } else if (intent === 'thinners') {
    lines.push(
      c.anticoagulants === true
        ? 'The caller said **yes**. Thrombolysis is usually ruled out; tell the hospital the drug and the last dose if you can find them. Thrombectomy is still possible.'
        : c.anticoagulants === false
          ? 'The caller said **no**. Nothing in the case rules thrombolysis out on that ground.'
          : '**Unknown.** Ask the patient or family, and look for a medication list or pill box: it decides whether thrombolysis is possible.',
    )
  } else if (intent === 'race') {
    lines.push(
      c.race_score === null
        ? 'RACE is not scored yet. Score its five items on the case page: face, arm, leg, head and eyes, and speech or neglect (0 to 9).'
        : lvo
          ? `**RACE ${c.race_score} of 9: large-vessel occlusion suspected** (5 or more). Such a patient may need thrombectomy, which only some hospitals do. That is why the routing weighs going straight to a thrombectomy centre.`
          : `**RACE ${c.race_score} of 9: no occlusion suspected** (below 5). The fastest thrombolysis matters most, so the nearest stroke unit is usually right.`,
    )
  } else {
    lines.push(
      'I explain this case and the stroke protocol: the thrombolysis window, why this hospital, the RACE score, the blood pressure and sugar limits, and what to tell the hospital.',
      'I don’t change the routing or make treatment decisions. Follow your protocol.',
    )
  }

  const asked = new Set(messages.filter((m) => m.role === 'user').map((m) => m.content.trim().toLowerCase()))
  return {
    reply: lines.filter(Boolean).join('\n\n'),
    suggestions: NEXT[intent].filter((s) => !asked.has(s.toLowerCase())).slice(0, 2),
  }
}
