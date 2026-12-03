// Deterministic preparation checklist for an incoming pre-alert (no LLM). Every item carries a short "why".
// Thresholds mirror the routing engine defaults: RACE >= 5 = suspected LVO, lysis window 4.5 h from LKW.

import type { Hospital, PrealertPayload } from '../../api/types'
import { toMs } from '../../lib/format'
import type { ChecklistKey } from './useCaseLocalState'

export const LYSIS_WINDOW_MIN = 270

export interface ChecklistItem {
  key: ChecklistKey
  label: string
  /** Should the team prepare this now? */
  recommended: boolean
  /** Deterministic one-line reason shown under the label. */
  why: string
  /** Caution worth highlighting (e.g. anticoagulants before lysis). */
  caution?: boolean
}

/** Minutes from LKW to `at` (ETA if known, else now); null if LKW unknown. */
export function lkwMinutesAt(p: PrealertPayload, now: number): number | null {
  if (!p.last_known_well) return null
  const lkw = toMs(p.last_known_well)
  if (!Number.isFinite(lkw)) return null
  const eta = p.eta_iso ? toMs(p.eta_iso) : NaN
  const at = Number.isFinite(eta) ? Math.max(eta, now) : now
  return (at - lkw) / 60000
}

export function prepChecklist(p: PrealertPayload, hospital: Hospital | undefined, now: number): ChecklistItem[] {
  const lvo = p.lvo_suspected
  const raceText = p.race === null ? 'RACE not assessed' : `RACE ${p.race}`
  const items: ChecklistItem[] = [
    {
      key: 'ct',
      label: lvo ? 'CT + CT angiography ready' : 'CT ready',
      recommended: true,
      why: lvo ? `${raceText} ≥ 5: suspected LVO, CTA confirms the occlusion` : 'Imaging on arrival for every suspected stroke',
    },
  ]

  // Hospitals without thrombectomy capability prepare the onward transfer instead of the angio suite.
  if (hospital && !hospital.thrombectomy) {
    items.push({
      key: 'transfer',
      label: 'Transfer to thrombectomy center pre-arranged',
      recommended: lvo,
      why: lvo ? 'Suspected LVO: thrombectomy is only possible at a center' : `${raceText} < 5: transfer on demand only`,
    })
  } else {
    items.push(
      {
        key: 'neuro_ir',
        label: 'Neuro-interventionalist alerted',
        recommended: lvo,
        why: lvo ? `${raceText} ≥ 5: suspected LVO` : `${raceText} < 5: standby only`,
      },
      {
        key: 'angio',
        label: 'Angio suite ready',
        recommended: lvo,
        why: lvo ? 'Groin puncture right after CTA' : 'Not needed unless CTA shows an occlusion',
      },
    )
  }

  const lkwMin = lkwMinutesAt(p, now)
  let lysis: ChecklistItem
  if (lkwMin === null) {
    lysis = {
      key: 'lysis',
      label: 'Lysis prepared',
      recommended: false,
      why: 'LKW unknown: decide after imaging (wake-up protocol)',
      caution: true,
    }
  } else if (lkwMin > LYSIS_WINDOW_MIN) {
    lysis = {
      key: 'lysis',
      label: 'Lysis prepared',
      recommended: false,
      why: `LKW ${Math.round(lkwMin)} min before arrival: outside the 4.5 h window`,
    }
  } else if (p.anticoagulants === true) {
    lysis = {
      key: 'lysis',
      label: 'Lysis prepared',
      recommended: false,
      why: 'On anticoagulants: check drug level / reversal before lysis',
      caution: true,
    }
  } else {
    lysis = {
      key: 'lysis',
      label: 'Lysis prepared',
      recommended: true,
      why: `About ${Math.round(LYSIS_WINDOW_MIN - lkwMin)} min of the 4.5 h window left at arrival${
        p.anticoagulants === null ? ' · anticoagulants unknown: ask' : ''
      }`,
      caution: p.anticoagulants === null,
    }
  }
  items.push(lysis)
  return items
}

/** One-line headline under the RACE gauge. */
export function headline(p: PrealertPayload, hospital: Hospital | undefined): string {
  if (!p.lvo_suspected) return 'No LVO signs: CT on arrival, check lysis eligibility'
  if (hospital && !hospital.thrombectomy) return 'Suspected LVO: CT/CTA, lysis check, then transfer for thrombectomy'
  return 'Suspected LVO: CT/CTA on arrival, angio suite on standby'
}
