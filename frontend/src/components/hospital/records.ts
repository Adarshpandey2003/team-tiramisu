import type { RelayRecord } from '../../api/types'

/** Stable row identity: a case can be re-sealed (reroute), so the ciphertext identifies one sealed alert. */
export const recordKey = (r: RelayRecord) => r.ciphertext_b64
