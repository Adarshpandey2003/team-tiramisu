// Deterministic preparation checklist for an incoming pre-alert (no LLM). Every item carries a short "why".
// Thresholds mirror the routing engine defaults: RACE >= 5 = suspected LVO, lysis window 4.5 h from LKW.

import type { Hospital, PrealertPayload } from '../../api/types'
import { toMs } from '../../lib/format'

/** 95 -> "1 h 35 min", 40 -> "40 min". */
const fmtDuration = (min: number) => {
  const m = Math.max(0, Math.round(min))
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`
}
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
  const high = `RACE ${p.race ?? '–'}, 5 or more`
  const low = p.race === null ? 'RACE not scored' : `RACE ${p.race}, below 5`
  const items: ChecklistItem[] = [
    {
      key: 'ct',
      label: lvo ? 'CT and CT angiography ready' : 'CT scanner ready',
      recommended: true,
      why: lvo
        ? `${high}: suspected large-vessel occlusion. CT angiography shows the clot.`
        : 'Every suspected stroke is scanned on arrival',
    },
  ]

  // Hospitals without thrombectomy capability prepare the onward transfer instead of the angio suite.
  if (hospital && !hospital.thrombectomy) {
    items.push({
      key: 'transfer',
      label: 'Transfer to a thrombectomy centre arranged',
      recommended: lvo,
      why: lvo
        ? 'Suspected large-vessel occlusion: only a thrombectomy centre can remove the clot'
        : `${low}: arrange only if the scan shows a clot`,
    })
  } else {
    items.push(
      {
        key: 'neuro_ir',
        label: 'Neuro-interventionalist called',
        recommended: lvo,
        why: lvo ? `${high}: suspected large-vessel occlusion` : `${low}: standby only`,
      },
      {
        key: 'angio',
        label: 'Angiography suite ready',
        recommended: lvo,
        why: lvo ? 'Thrombectomy (groin puncture) right after the CT angiography' : 'Only needed if the scan shows a clot',
      },
    )
  }

  const lkwMin = lkwMinutesAt(p, now)
  let lysis: ChecklistItem
  if (lkwMin === null) {
    lysis = {
      key: 'lysis',
      label: 'Clot-dissolving drug (lysis) prepared',
      recommended: false,
      why: 'Last known well is unknown: decide after the scan (wake-up protocol)',
      caution: true,
    }
  } else if (lkwMin > LYSIS_WINDOW_MIN) {
    lysis = {
      key: 'lysis',
      label: 'Clot-dissolving drug (lysis) prepared',
      recommended: false,
      why: `Last known well ${fmtDuration(lkwMin)} before arrival: past the 4.5 h window`,
    }
  } else if (p.anticoagulants === true) {
    lysis = {
      key: 'lysis',
      label: 'Clot-dissolving drug (lysis) prepared',
      recommended: false,
      why: 'Takes blood thinners: check the drug level or reverse it before lysis',
      caution: true,
    }
  } else {
    lysis = {
      key: 'lysis',
      label: 'Clot-dissolving drug (lysis) prepared',
      recommended: true,
      why: `About ${fmtDuration(LYSIS_WINDOW_MIN - lkwMin)} of the 4.5 h window left at arrival${
        p.anticoagulants === null ? '. Blood thinners unknown: ask on arrival' : ''
      }`,
      caution: p.anticoagulants === null,
    }
  }
  items.push(lysis)
  return items
}

/** What the team should expect, in one sentence. */
export function headline(p: PrealertPayload, hospital: Hospital | undefined): string {
  if (!p.lvo_suspected) return 'No signs of a large-vessel occlusion. Scan on arrival, then decide on lysis.'
  if (hospital && !hospital.thrombectomy)
    return 'Suspected large-vessel occlusion. Scan with angiography, decide on lysis, then transfer for thrombectomy.'
  return 'Suspected large-vessel occlusion. Scan with angiography on arrival, angiography suite on standby.'
}
