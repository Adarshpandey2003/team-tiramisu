// Opens the sealed pre-alerts addressed to this hospital, in the browser, with the key from this tab.
// Plaintext only lives in React state of this tab; it is never sent back, cached server-side or logged.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PrealertPayload, RelayRecord } from '../../api/types'
import { openSealed, type KeyPair } from '../../lib/crypto'

export type AlertView =
  | { kind: 'open'; payload: PrealertPayload }
  | { kind: 'pending' } // decrypting
  | { kind: 'failed' } // addressed to us but the loaded key cannot open it
  | { kind: 'nokey' } // addressed to us, no key loaded
  | { kind: 'foreign' } // addressed to another hospital: unreadable by design

interface Cache {
  pk: string | null
  /** ciphertext_b64 -> payload (null = could not open) */
  map: Record<string, PrealertPayload | null>
}

const EMPTY: Cache['map'] = {}

export function useDecryptedAlerts(
  records: RelayRecord[] | undefined,
  hospitalId: string,
  pair: KeyPair | null,
): (record: RelayRecord) => AlertView {
  const [cache, setCache] = useState<Cache>({ pk: null, map: {} })
  const inflight = useRef(new Set<string>())
  const pk = pair?.publicKeyB64 ?? null
  const map = cache.pk === pk ? cache.map : EMPTY

  useEffect(() => {
    if (!pair || !records) return
    const todo = records.filter(
      (r) =>
        r.target_hospital_id === hospitalId &&
        !(r.ciphertext_b64 in map) &&
        !inflight.current.has(pair.publicKeyB64 + r.ciphertext_b64),
    )
    for (const r of todo) {
      const tag = pair.publicKeyB64 + r.ciphertext_b64
      inflight.current.add(tag)
      openSealed(r.ciphertext_b64, pair.publicKey, pair.secretKey)
        .catch(() => null)
        .then((payload) => {
          inflight.current.delete(tag)
          setCache((prev) => ({
            pk: pair.publicKeyB64,
            map: { ...(prev.pk === pair.publicKeyB64 ? prev.map : {}), [r.ciphertext_b64]: payload },
          }))
        })
    }
  }, [records, hospitalId, pair, map])

  return useCallback(
    (r: RelayRecord): AlertView => {
      if (r.target_hospital_id !== hospitalId) return { kind: 'foreign' }
      if (!pair) return { kind: 'nokey' }
      if (!(r.ciphertext_b64 in map)) return { kind: 'pending' }
      const payload = map[r.ciphertext_b64]
      return payload ? { kind: 'open', payload } : { kind: 'failed' }
    },
    [hospitalId, pair, map],
  )
}
