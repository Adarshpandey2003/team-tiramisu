// Runs in plain Node (not jsdom): jsdom's TextEncoder returns Uint8Arrays from another realm, which libsodium
// rejects. sessionStorage is replaced by a tiny in-memory stub below.
import sodium from 'libsodium-wrappers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PrealertPayload } from '../api/types'
import {
  b64decode,
  b64encode,
  clearStoredSecretKey,
  hasStoredSecretKey,
  keyMatchesPublished,
  loadSecretKey,
  loadStoredKeyPair,
  openSealed,
  openSealedBytes,
  parseSecretKeyText,
  storeSecretKey,
} from './crypto'

const payload: PrealertPayload = {
  case_id: 'TIB-ABC234',
  race: 7,
  lvo_suspected: true,
  last_known_well: '2026-12-04T09:00:00Z',
  anticoagulants: false,
  age_band: '70-79',
  eta_iso: '2026-12-04T10:23:00Z',
  strategy: 'mothership',
  unit_id: 'RTW-SAW-1',
}

/** What the backend does: PyNaCl SealedBox(pk).encrypt(json) == crypto_box_seal. */
function seal(message: string | Uint8Array, publicKey: Uint8Array): string {
  const bytes = typeof message === 'string' ? new TextEncoder().encode(message) : message
  return b64encode(sodium.crypto_box_seal(bytes, publicKey))
}

class MemoryStorage {
  private map = new Map<string, string>()
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v))
  }
  removeItem(k: string) {
    this.map.delete(k)
  }
  clear() {
    this.map.clear()
  }
}
vi.stubGlobal('sessionStorage', new MemoryStorage())

let hospital: { publicKey: Uint8Array; privateKey: Uint8Array }
let other: { publicKey: Uint8Array; privateKey: Uint8Array }

beforeAll(async () => {
  await sodium.ready
  hospital = sodium.crypto_box_keypair()
  other = sodium.crypto_box_keypair()
})

describe('base64', () => {
  it('round-trips and matches Python base64.b64encode', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
    expect(b64encode(bytes)).toBe('AAEC+vv8/f7/')
    expect(Array.from(b64decode(b64encode(bytes)))).toEqual(Array.from(bytes))
  })
  it('accepts url-safe alphabet, missing padding and whitespace', () => {
    expect(Array.from(b64decode('AAEC-vv8_f7_'))).toEqual([0, 1, 2, 250, 251, 252, 253, 254, 255])
    expect(Array.from(b64decode('AQ'))).toEqual([1])
    expect(Array.from(b64decode(' AQI=\n'))).toEqual([1, 2])
  })
  it('throws on impossible lengths', () => {
    expect(() => b64decode('A')).toThrow()
    expect(() => b64decode('AAAAA')).toThrow()
  })
})

describe('parseSecretKeyText / loadSecretKey', () => {
  it('reads a keys/<ID>.key file (base64 + newline) and derives the public key', async () => {
    const text = b64encode(hospital.privateKey) + '\n'
    const pair = await loadSecretKey(text)
    expect(Array.from(pair.secretKey)).toEqual(Array.from(hospital.privateKey))
    expect(Array.from(pair.publicKey)).toEqual(Array.from(hospital.publicKey))
    expect(pair.publicKeyB64).toBe(b64encode(hospital.publicKey))
  })
  it('accepts a JSON key file', () => {
    const b64 = b64encode(hospital.privateKey)
    for (const field of ['secret_key', 'sk', 'private_key']) {
      expect(Array.from(parseSecretKeyText(JSON.stringify({ [field]: b64 })))).toEqual(Array.from(hospital.privateKey))
    }
    expect(() => parseSecretKeyText('{"public_key": "x"}')).toThrow(/secret_key/)
  })
  it('rejects keys that are not 32 bytes', () => {
    expect(() => parseSecretKeyText(b64encode(new Uint8Array(31)))).toThrow(/32 bytes/)
    expect(() => parseSecretKeyText(b64encode(new Uint8Array(36)))).toThrow(/32 bytes/)
  })
})

describe('keyMatchesPublished', () => {
  it('compares the derived public key with the server-published one', async () => {
    const pair = await loadSecretKey(b64encode(hospital.privateKey))
    expect(keyMatchesPublished(pair, b64encode(hospital.publicKey))).toBe(true)
    expect(keyMatchesPublished(pair, b64encode(other.publicKey))).toBe(false)
    expect(keyMatchesPublished(pair, null)).toBe(false)
    expect(keyMatchesPublished(pair, undefined)).toBe(false)
    expect(keyMatchesPublished(pair, '%%%')).toBe(false)
    expect(keyMatchesPublished(pair, b64encode(new Uint8Array(16)))).toBe(false)
  })
})

describe('openSealed', () => {
  it('decrypts a pre-alert sealed for this hospital', async () => {
    const ct = seal(JSON.stringify(payload), hospital.publicKey)
    expect(await openSealed(ct, hospital.publicKey, hospital.privateKey)).toEqual(payload)
  })

  it('returns null for an alert sealed for another hospital (wrong key)', async () => {
    const ct = seal(JSON.stringify(payload), other.publicKey)
    expect(await openSealed(ct, hospital.publicKey, hospital.privateKey)).toBeNull()
    expect(await openSealedBytes(ct, hospital.publicKey, hospital.privateKey)).toBeNull()
  })

  it('returns null for a tampered ciphertext', async () => {
    const raw = b64decode(seal(JSON.stringify(payload), hospital.publicKey))
    raw[raw.length - 1] ^= 0x01
    expect(await openSealed(b64encode(raw), hospital.publicKey, hospital.privateKey)).toBeNull()
  })

  it('returns null for invalid base64 or truncated input', async () => {
    expect(await openSealed('A', hospital.publicKey, hospital.privateKey)).toBeNull()
    expect(await openSealed('AAAA', hospital.publicKey, hospital.privateKey)).toBeNull()
  })

  it('returns null when the plaintext is not a pre-alert payload', async () => {
    const open = (msg: string) => openSealed(seal(msg, hospital.publicKey), hospital.publicKey, hospital.privateKey)
    expect(await open('not json')).toBeNull()
    expect(await open('null')).toBeNull()
    expect(await open('{"race": 7}')).toBeNull()
    expect(await open('{"case_id": 42}')).toBeNull()
  })

  it('openSealedBytes returns the raw plaintext', async () => {
    const bytes = await openSealedBytes(seal('hallo', hospital.publicKey), hospital.publicKey, hospital.privateKey)
    expect(bytes && new TextDecoder().decode(bytes)).toBe('hallo')
  })
})

describe('sessionStorage key handling', () => {
  afterEach(() => sessionStorage.clear())

  it('stores, restores and clears the key per hospital', async () => {
    const pair = await loadSecretKey(b64encode(hospital.privateKey))
    expect(hasStoredSecretKey('LG')).toBe(false)
    expect(await loadStoredKeyPair('LG')).toBeNull()

    storeSecretKey('LG', pair)
    expect(hasStoredSecretKey('LG')).toBe(true)
    expect(hasStoredSecretKey('UEL')).toBe(false)
    const restored = await loadStoredKeyPair('LG')
    expect(restored?.publicKeyB64).toBe(pair.publicKeyB64)

    clearStoredSecretKey('LG')
    expect(hasStoredSecretKey('LG')).toBe(false)
  })

  it('drops a corrupt stored key instead of throwing', async () => {
    sessionStorage.setItem('tib.sk.LG', 'not-a-key')
    expect(await loadStoredKeyPair('LG')).toBeNull()
    expect(hasStoredSecretKey('LG')).toBe(false)
  })
})
