# Time Is Brain: privacy note

**Scope.** This is a hackathon prototype. It runs on **synthetic data only**: invented calls, patients, addresses and phone numbers. No real patient data has gone into it.

## 1. What data, and who sees it (data minimisation, Art. 5(1)(c))
| Data | Dispatch | Ambulance (assigned unit only) | Receiving hospital | Other hospitals | Relay / ledger |
|---|---|---|---|---|---|
| Address, callback number, exact position | yes | yes (to reach the patient) | **no** | no | no |
| RACE score, LVO flag, last-known-well, anticoagulants | yes | yes | yes, **sealed** | ciphertext only (shown as locked) | ciphertext only |
| Age | exact | exact | **none** (field kept, always null) | no | no |
| Event facts (alarm, routing, pre-alert, arrival, needle, groin) | yes | own cases | its own status only | no | **salted SHA-256 digest only** |

The pre-alert payload is fixed by schema (`PrealertPayload`): case id, RACE, LVO flag, last-known-well, anticoagulants, ETA, strategy and unit. It contains no name, address, phone number, coordinates or age (`age_band` stays in the schema for compatibility but is always null since 2026-12-04: the handout data has no age, routing does not need it). The WebSocket fan-out follows the same rules. A hospital socket never receives plaintext case data. An ambulance socket only receives cases assigned to its own unit.

## 2. Processing close to the source (Art. 25, privacy by design)
- **Routing runs locally.** The decision uses a precomputed travel-time matrix shipped with the app, so incident coordinates never leave the system. Map polylines use a public routing server with synthetic demo points only. Production would self-host it.
- **The LLM only extracts** fields from the call. RACE, the checklist and the routing decision are deterministic Python with a readable "why". In production the model runs **locally** (Ollama, Gemma 3n). DeepSeek, a cloud API outside the EU, is used **only in development with synthetic transcripts**, and the UI badge shows "cloud · dev only". Speech-to-text follows the same split: browser cloud speech in dev, on-device or local Whisper in production.
- **Geocoding the incident address.** `GEOCODER=online` sends the address to the public Photon/Nominatim services (third parties), so it is used **only in development with synthetic addresses**. Production uses self-hosted Photon/Nominatim, or `GEOCODER=offline`, which matches against a bundled gazetteer locally (town precision) and sends nothing out. Addresses are never logged (query strings are redacted from access and HTTP-client logs).
- **Local speech-to-text.** The `whisper` STT provider runs Whisper large-v3-turbo (faster-whisper) on the dispatch PC itself (GPU or CPU): **no audio leaves the machine**. Audio chunks are decoded in memory, never written to disk or stored, and neither audio nor transcript text is logged.
- **Transcripts are never logged.** Logs contain case ids, event types, provider and latency only.

## 3. End-to-end encryption to the receiving hospital (Art. 32)
- Each hospital has an X25519 keypair (`scripts/gen_keys.py`). Public keys are published (`/api/prealerts/pubkeys`). The **secret key never touches the server**: it is loaded into the hospital browser from a key file and kept in `sessionStorage`.
- The backend seals the pre-alert with a libsodium **sealed box** (`crypto_box_seal`: ephemeral X25519, XSalsa20-Poly1305). Once sealed, neither the server nor the relay can read it. Only the target hospital can open it in its browser. Tampering is detected. Python/JS interop is checked by `scripts/js_seal_check.mjs`.
- Every hospital sees that an alert exists (🔒) but cannot read it. If the patient is rerouted, the alert is re-sealed for the new hospital and the old row is deleted.

## 4. Storage limitation and erasure (Art. 5(1)(e), Art. 17)
- Case state lives **in memory**. The relay holds **ciphertext only**, with a TTL (`PREALERT_TTL_MIN`, default 240 min). Expired rows are purged automatically.
- `DELETE /api/cases/{id}` erases the case, all relay rows and all digest salts, and tells every screen to drop the case. Running it twice does nothing more, and the response reports exactly what was erased.

## 5. Digests on a public ledger: what goes on-chain and what stays off
- **On the ledger** (simulated now, Hedera HCS as the stretch goal): `{event, sha256(salt || canonical_json(event)), minute timestamp}`. No case id, no plaintext and no hospital.
- **Off-chain:** the 256-bit random salt for each event, stored per case on the server. With the salt and the event facts, an auditor can prove that "arrival was recorded at 10:30" without the ledger revealing anything.
- **After erasure** the salts are gone. The digests stay public but can no longer be linked to anyone, because without the salt the event cannot be brute-forced. This is how an immutable ledger and the right to erasure can coexist.

## 6. GDPR articles touched
- **Art. 5**: minimisation, purpose limitation, storage limitation.
- **Art. 9**: health data is a special category. Real operation would rely on Art. 9(2)(c) (vital interests) and Art. 9(2)(h) (healthcare), together with the state emergency-services law.
- **Art. 17**: erasure.
- **Art. 25**: privacy by design and by default.
- **Art. 32**: security of processing (E2E encryption, least privilege, short retention).

## 7. Production hardening (not done in the prototype)
- Authentication and authorisation per role and unit (OIDC, mTLS for hospitals). WebSocket rooms currently trust the URL.
- Keys in an HSM or smartcard at each hospital, a key-rotation and revocation process, and signed public-key distribution.
- Self-hosted routing engine, geocoder (Photon/Nominatim) and local LLM/STT only. No third-country transfers (Art. 44 ff.).
- Persistent stores encrypted at rest in an EU region, with retention rules and audit logs that contain no health data.
- A DPIA (Art. 35), data processing agreements (Art. 28), and a records-of-processing entry (Art. 30).
- A real Hedera HCS topic in place of the simulated ledger. Salt escrow for legally required audit periods.
- Sign pre-alerts (sender authenticity) in addition to sealing them (confidentiality).
