// Browser-side decryption of sealed pre-alerts (libsodium crypto_box_seal == PyNaCl SealedBox).
// The hospital's X25519 secret key never leaves this browser tab: it is kept in sessionStorage
// (cleared when the tab closes) under a per-hospital key, and is never sent to the server or logged.

import sodium from 'libsodium-wrappers'
import type { PrealertPayload } from '../api/types'

export interface KeyPair {
  /** 32-byte X25519 secret key */
  secretKey: Uint8Array
  /** 32-byte X25519 public key derived with crypto_scalarmult_base */
  publicKey: Uint8Array
  /** standard base64 of `publicKey` (compare with GET /api/prealerts/pubkeys) */
  publicKeyB64: string
}

const STORAGE_PREFIX = 'tib.sk.'

/** Resolves once libsodium's WASM/asm.js is initialised; returns the sodium module. */
export async function sodiumReady(): Promise<typeof sodium> {
  await sodium.ready
  return sodium
}

/** Decode standard or URL-safe base64, with or without padding/whitespace. Throws on invalid input. */
export function b64decode(input: string): Uint8Array {
  let s = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  if (s.length % 4 === 1) throw new Error('Invalid base64 length')
  while (s.length % 4 !== 0) s += '='
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Standard base64 with padding (same as Python's base64.b64encode). */
export function b64encode(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

/**
 * Parse the contents of a `keys/<ID>.key` file: base64 (std or url-safe) of the 32-byte secret key.
 * Also accepts a JSON object `{"secret_key": "<b64>"}` (or `sk`/`private_key`) for robustness.
 */
export function parseSecretKeyText(text: string): Uint8Array {
  let candidate = text.trim()
  if (candidate.startsWith('{')) {
    const obj = JSON.parse(candidate) as Record<string, unknown>
    const v = obj.secret_key ?? obj.sk ?? obj.private_key
    if (typeof v !== 'string') throw new Error('Key JSON has no secret_key field')
    candidate = v
  }
  const sk = b64decode(candidate)
  if (sk.length !== 32) throw new Error(`Secret key must be 32 bytes, got ${sk.length}`)
  return sk
}

/** Load a base64 secret key and derive its public key (X25519 base-point multiplication). */
export async function loadSecretKey(secretKeyB64: string): Promise<KeyPair> {
  const s = await sodiumReady()
  const secretKey = parseSecretKeyText(secretKeyB64)
  const publicKey = s.crypto_scalarmult_base(secretKey)
  return { secretKey, publicKey, publicKeyB64: b64encode(publicKey) }
}

/** Read a key file chosen via <input type="file">, validate it and return the key pair. */
export async function readKeyFile(file: File): Promise<KeyPair> {
  return loadSecretKey(await file.text())
}

// ---------- sessionStorage (per hospital id, this tab only) ----------

export function storeSecretKey(hospitalId: string, pair: KeyPair): void {
  sessionStorage.setItem(STORAGE_PREFIX + hospitalId, b64encode(pair.secretKey))
}

export function hasStoredSecretKey(hospitalId: string): boolean {
  return sessionStorage.getItem(STORAGE_PREFIX + hospitalId) !== null
}

export function clearStoredSecretKey(hospitalId: string): void {
  sessionStorage.removeItem(STORAGE_PREFIX + hospitalId)
}

/** Restore the key pair saved for `hospitalId` in this tab, or null (also null if the stored value is corrupt). */
export async function loadStoredKeyPair(hospitalId: string): Promise<KeyPair | null> {
  const stored = sessionStorage.getItem(STORAGE_PREFIX + hospitalId)
  if (!stored) return null
  try {
    return await loadSecretKey(stored)
  } catch {
    clearStoredSecretKey(hospitalId)
    return null
  }
}

/** True if the derived public key equals the server-published one (wrong key file guard). */
export function keyMatchesPublished(pair: KeyPair, publishedB64: string | undefined | null): boolean {
  if (!publishedB64) return false
  try {
    const pub = b64decode(publishedB64)
    return pub.length === pair.publicKey.length && pub.every((b, i) => b === pair.publicKey[i])
  } catch {
    return false
  }
}

// ---------- open sealed boxes ----------

/** Raw open: returns the plaintext bytes, or null if this key cannot open the box (addressed to someone else). */
export async function openSealedBytes(
  ciphertextB64: string,
  publicKey: Uint8Array,
  secretKey: Uint8Array,
): Promise<Uint8Array | null> {
  const s = await sodiumReady()
  try {
    return s.crypto_box_seal_open(b64decode(ciphertextB64), publicKey, secretKey)
  } catch {
    return null
  }
}

/** Decrypt a `RelayRecord.ciphertext_b64` into a `PrealertPayload`, or null if not ours / not valid JSON. */
export async function openSealed(
  ciphertextB64: string,
  publicKey: Uint8Array,
  secretKey: Uint8Array,
): Promise<PrealertPayload | null> {
  const bytes = await openSealedBytes(ciphertextB64, publicKey, secretKey)
  if (!bytes) return null
  try {
    const obj = JSON.parse(new TextDecoder().decode(bytes)) as PrealertPayload
    return obj && typeof obj === 'object' && typeof obj.case_id === 'string' ? obj : null
  } catch {
    return null
  }
}
