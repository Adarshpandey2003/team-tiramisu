// Interop proof: a pre-alert sealed by the backend (PyNaCl SealedBox) opens in libsodium-wrappers
// (what the hospital browser uses), and a libsodium crypto_box_seal ciphertext opens in PyNaCl.
//
// Run from the repo root:   node scripts/js_seal_check.mjs
// Needs frontend/node_modules (npm install in frontend/) and the backend venv (or set PYTHON=...).
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND = join(ROOT, 'backend')
const require = createRequire(join(ROOT, 'frontend', 'package.json'))
const sodium = require('libsodium-wrappers')

function python() {
  if (process.env.PYTHON) return process.env.PYTHON
  for (const p of [join(BACKEND, '.venv', 'Scripts', 'python.exe'), join(BACKEND, '.venv', 'bin', 'python')]) {
    if (existsSync(p)) return p
  }
  return 'python'
}

function runPython(code, input) {
  return execFileSync(python(), ['-c', code], { cwd: BACKEND, input, encoding: 'utf-8' })
}

// 1. Python seals: a fresh keypair + (if generated) the real UKMD hospital key.
const PY_SEAL = `
import base64, json
from pathlib import Path
from nacl.public import PrivateKey
from app.cases.models import PrealertPayload
from app.privacy.seal import canonical_json, seal_for
payload = PrealertPayload(case_id="TIB-TEST42", race=7, lvo_suspected=True, last_known_well="2026-12-04T09:10:00Z",
    anticoagulants=False, age_band="70-79", eta_iso="2026-12-04T10:05:00Z", strategy="mothership", unit_id="RTW-SAW-1")
sk = PrivateKey.generate()
out = {"vectors": [{"name": "fresh keypair", "pk": base64.b64encode(bytes(sk.public_key)).decode(),
       "sk": base64.b64encode(bytes(sk)).decode(),
       "ct": seal_for(base64.b64encode(bytes(sk.public_key)).decode(), payload)}],
       "plaintext": canonical_json(payload).decode("utf-8")}
key_file, pub_file = Path("keys/UKMD.key"), Path("data/hospital_pubkeys.json")
if key_file.exists() and pub_file.exists():
    pk = json.loads(pub_file.read_text())["UKMD"]
    out["vectors"].append({"name": "UKMD key from gen_keys.py", "pk": pk,
                           "sk": key_file.read_text().strip(), "ct": seal_for(pk, payload)})
print(json.dumps(out))
`

// 2. Python opens what libsodium sealed.
const PY_OPEN = `
import json, sys
from app.privacy.seal import open_sealed
v = json.load(sys.stdin)
print(open_sealed(v["ct"], v["sk"]).decode("utf-8"))
`

await sodium.ready
const B64 = sodium.base64_variants.ORIGINAL
const { vectors, plaintext } = JSON.parse(runPython(PY_SEAL))
let failures = 0

for (const v of vectors) {
  const pk = sodium.from_base64(v.pk, B64)
  const sk = sodium.from_base64(v.sk, B64)
  // The browser only has the secret key file; check the public key derives from it, as the UI does.
  const derived = sodium.to_base64(sodium.crypto_scalarmult_base(sk), B64)
  const opened = sodium.to_string(sodium.crypto_box_seal_open(sodium.from_base64(v.ct, B64), pk, sk))
  const ok = opened === plaintext && derived === v.pk
  failures += ok ? 0 : 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} Python seal -> libsodium open (${v.name}): ${opened.slice(0, 60)}...`)

  // A different hospital's key must not open it.
  const other = sodium.crypto_box_keypair()
  let rejected = false
  try { sodium.crypto_box_seal_open(sodium.from_base64(v.ct, B64), other.publicKey, other.privateKey) } catch { rejected = true }
  failures += rejected ? 0 : 1
  console.log(`${rejected ? 'OK  ' : 'FAIL'} wrong key cannot open (${v.name})`)
}

const fresh = vectors[0]
const jsCt = sodium.to_base64(sodium.crypto_box_seal(plaintext, sodium.from_base64(fresh.pk, B64)), B64)
const pyOpened = runPython(PY_OPEN, JSON.stringify({ ct: jsCt, sk: fresh.sk })).trim()
const back = pyOpened === plaintext
failures += back ? 0 : 1
console.log(`${back ? 'OK  ' : 'FAIL'} libsodium seal -> PyNaCl open`)

console.log(failures ? `${failures} check(s) FAILED` : 'ALL INTEROP CHECKS PASSED')
process.exit(failures ? 1 : 0)
