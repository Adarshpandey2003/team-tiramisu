// Hospital secret key lifecycle for the Hospital page.
// The key is read from a file (backend/keys/<ID>.key) or pasted, verified against the server-published public key,
// kept in sessionStorage for this tab only (lib/crypto), and never sent anywhere or logged.

import { useCallback, useEffect, useState } from 'react'
import type { PubkeyMap } from '../../api/client'
import {
  clearStoredSecretKey,
  keyMatchesPublished,
  loadSecretKey,
  loadStoredKeyPair,
  storeSecretKey,
  type KeyPair,
} from '../../lib/crypto'

/**
 * - `none`        no key loaded in this tab
 * - `match`       derived public key == published key for this hospital
 * - `mismatch`    derived public key differs (wrong file); decryption will fail
 * - `unverified`  key loaded but the published keys could not be fetched (backend down)
 * - `unpublished` the server publishes no key for this hospital id
 */
export type KeyStatus = 'none' | 'match' | 'mismatch' | 'unverified' | 'unpublished'

export interface HospitalKey {
  pair: KeyPair | null
  status: KeyStatus
  /** Restoring a stored key or reading a file. */
  busy: boolean
  /** Still looking for a key stored in this tab (show neither the key nor the picker yet). */
  restoring: boolean
  /** Last load error (bad file, wrong hospital). Cleared on the next successful load. */
  error: string | null
  load: (source: File | string) => Promise<boolean>
  clear: () => void
}

/** Which hospital a public key belongs to, if any (used to explain a wrong-file mismatch). */
export function ownerOfPublicKey(pair: KeyPair, pubkeys: PubkeyMap | undefined): string | null {
  if (!pubkeys) return null
  return Object.keys(pubkeys).find((id) => keyMatchesPublished(pair, pubkeys[id])) ?? null
}

export function keyStatus(pair: KeyPair | null, hospitalId: string, pubkeys: PubkeyMap | undefined): KeyStatus {
  if (!pair) return 'none'
  if (!pubkeys) return 'unverified'
  const published = pubkeys[hospitalId]
  if (!published) return 'unpublished'
  return keyMatchesPublished(pair, published) ? 'match' : 'mismatch'
}

export function useHospitalKey(hospitalId: string, pubkeys: PubkeyMap | undefined): HospitalKey {
  // The pair is tagged with the hospital it was loaded for, so switching hospitals never shows a stale key.
  const [state, setState] = useState<{ hospitalId: string; pair: KeyPair | null }>({ hospitalId, pair: null })
  // The hospital whose stored key has been restored; anything else means "still restoring".
  const [restoredFor, setRestoredFor] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<{ hospitalId: string; message: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    loadStoredKeyPair(hospitalId)
      .then((pair) => {
        if (!cancelled) setState({ hospitalId, pair })
      })
      .catch(() => {
        if (!cancelled) setState({ hospitalId, pair: null })
      })
      .finally(() => {
        if (!cancelled) setRestoredFor(hospitalId)
      })
    return () => {
      cancelled = true
    }
  }, [hospitalId])

  const load = useCallback(
    async (source: File | string): Promise<boolean> => {
      setReading(true)
      try {
        const text = typeof source === 'string' ? source : await source.text()
        let pair: KeyPair
        try {
          pair = await loadSecretKey(text)
        } catch {
          throw new Error('Not a valid key: expected one base64 line encoding 32 bytes (backend/keys/<ID>.key).')
        }
        if (pubkeys) {
          const published = pubkeys[hospitalId]
          if (published && !keyMatchesPublished(pair, published)) {
            const owner = ownerOfPublicKey(pair, pubkeys)
            throw new Error(
              owner
                ? `Key mismatch: this is the key of ${owner}, not ${hospitalId}. It was not loaded.`
                : `Key mismatch: this key does not belong to ${hospitalId}. It was not loaded.`,
            )
          }
        }
        storeSecretKey(hospitalId, pair)
        setState({ hospitalId, pair })
        setError(null)
        return true
      } catch (e) {
        setError({ hospitalId, message: e instanceof Error ? e.message : 'Could not read the key.' })
        return false
      } finally {
        setReading(false)
      }
    },
    [hospitalId, pubkeys],
  )

  const clear = useCallback(() => {
    clearStoredSecretKey(hospitalId)
    setState({ hospitalId, pair: null })
    setError(null)
  }, [hospitalId])

  const pair = state.hospitalId === hospitalId ? state.pair : null
  return {
    pair,
    status: keyStatus(pair, hospitalId, pubkeys),
    busy: restoredFor !== hospitalId || reading,
    restoring: restoredFor !== hospitalId,
    error: error?.hospitalId === hospitalId ? error.message : null,
    load,
    clear,
  }
}
