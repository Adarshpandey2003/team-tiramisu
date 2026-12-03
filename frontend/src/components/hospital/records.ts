import type { RelayRecord } from '../../api/types'

/** Stable row identity: a case can be re-sealed (reroute), so the ciphertext identifies one sealed alert. */
export const recordKey = (r: RelayRecord) => r.ciphertext_b64

/** Own alerts first, then newest first. */
export function sortRecords(records: RelayRecord[], hospitalId: string): RelayRecord[] {
  return [...records].sort((a, b) => {
    const own = Number(b.target_hospital_id === hospitalId) - Number(a.target_hospital_id === hospitalId)
    return own || b.created_at.localeCompare(a.created_at)
  })
}
