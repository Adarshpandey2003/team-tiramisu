# API contract (source of truth for frontend ↔ backend)

Types: `backend/app/{triage/schema.py, routing/models.py, cases/models.py}` ⇄ `frontend/src/api/types.ts`.
JSON is snake_case on the wire. Times are ISO-8601 UTC strings; durations are minutes (float).
Backend on `:8000`, Vite on `:5173` proxies `/api` and `/ws`.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/health` | – | `{status, time, llm_provider, routing_provider, relay_store}` |
| GET | `/api/llm/health` | – | `LlmHealth` `{provider, model, is_local, ok, latency_ms, error?}` (cached ≤60 s, `?probe=1` forces a live call) |
| POST | `/api/llm/provider` | `{provider: "deepseek"\|"ollama"\|"mock"}` | `LlmHealth` — runtime switch for live A/B (P1) |
| GET | `/api/hospitals` | – | `Hospital[]` |
| GET | `/api/hospitals/units` | – | `Unit[]` `{id, name, base_lat, base_lng}` ambulance units (from `data/units.json`) |
| POST | `/api/routing/decide` | `DecideRequest` | `Decision` |
| GET | `/api/routing/geometry` | `?from_lat&from_lng&to=<hospital_id>` or `?from_hospital=<id>&to=<id>` | GeoJSON `Feature<LineString>` with `properties {source: "osrm"\|"straight", duration_min, distance_km}` |
| GET | `/api/region/grid` | `?race=7&lkw_minutes_ago=60&anticoagulants=false` | GeoJSON `FeatureCollection<Point, RegionCellProps>` + top-level `cell_size_deg` |
| GET | `/api/region/scenarios` | – | `Scenario[]` `{id, name, description, lat, lng, race, lkw_minutes_ago, anticoagulants}` (Salzwedel pitch scenario first) |
| POST | `/api/triage/extract` | `ExtractRequest` | `ExtractResponse` |
| GET | `/api/cases` | – | `Case[]` (dispatch view) |
| GET | `/api/cases/{id}` | – | `Case` |
| POST | `/api/cases` | `CreateCaseRequest` | `Case` (decision computed with `phase="dispatch"`; race unknown → treated as LVO-unknown) |
| POST | `/api/cases/{id}/dispatch` | `{unit_id}` | `Case` |
| POST | `/api/cases/{id}/race` | `RaceRequest` | `Case` (re-decides with `phase="scene"`) |
| POST | `/api/cases/{id}/prealert` | `{hospital_id?}` | `RelayRecord` (sealed for the hospital; old relay rows for this case are deleted = reroute) |
| POST | `/api/cases/{id}/status` | `{event, at?}` | `Case` |
| POST | `/api/cases/{id}/assistant` | `AssistantRequest` `{messages: {role: "user"\|"assistant", content}[], vitals?: {sugar?, spo2?, sys?, dia?}}`; the last turn is the crew's question | `AssistantReply` `{reply, suggestions, provider, model, is_local}`: `reply` is Markdown, `suggestions` are follow-up questions. The crew's case assistant, on the configured LLM: it explains this case, its routing and the stroke protocol, and never changes the decision. Messages and vitals are used for this answer only: never stored, never logged. 422 unless `messages` ends with a `user` turn |
| DELETE | `/api/cases/{id}` | – | `{deleted: true, case_id, erased: {case: bool, relay_rows: int, salts: int}}` |
| GET | `/api/prealerts` | `?hospital_id=` optional | `RelayRecord[]` — ciphertext only; every hospital sees all rows but can open only its own |
| GET | `/api/prealerts/pubkeys` | – | `{hospital_id: public_key_b64}` |
| GET | `/api/prealerts/ledger` | – | `LedgerEntry[]` `{event: "alarm"\|"routing"\|"prealert"\|"arrival"\|"needle"\|"groin", digest, ts}` — salted SHA-256 digests only (simulated public ledger; Hedera stretch) |
| WS | `/ws/{role}/{id}` | role ∈ dispatch, ambulance, hospital, region | stream of `WsEvent` |

## WebSocket fan-out (privacy-aware)
Envelope: `WsEvent {type, case_id, data, ts}`. On connect the server sends `{type:"hello"}`.
- `dispatch/*`, `region/*`: every event; `data.case` = full `Case`.
- `ambulance/{unit_id}`: `case.*` / `status.changed` events only for cases with `unit_id == {unit_id}`; `data.case` = full `Case` (crew needs address + callback).
- `hospital/{hospital_id}`: `prealert.new` / `prealert.deleted` with `data.record` = `RelayRecord` (ciphertext, sent to ALL hospitals so others visibly see 🔒); `status.changed` with `data = {event, at}` only; `case.deleted` with only `case_id`. Never plaintext case data.

## Privacy model
- Hospital X25519 keypairs: `scripts/gen_keys.py` → `backend/data/hospital_pubkeys.json` (public, committed) and `backend/keys/<ID>.key` (secret, base64, git-ignored). The server never reads secret keys.
- Seal: PyNaCl `SealedBox(pk).encrypt(json)` == libsodium `crypto_box_seal`; browser opens with `crypto_box_seal_open(ct, pk, sk)`.
- Pre-alert payload = `PrealertPayload` only (no name/address/phone/exact coordinates).
- Erasure: `DELETE /api/cases/{id}` removes the case, relay rows and digest salts → digests become unlinkable.

## Demo IDs
Units: `RTW-MD-1` (Magdeburg), `RTW-SAW-1` (Salzwedel), `RTW-HAL-1` (Halle), `RTW-WR-1` (Wernigerode).
Case ids: `TIB-` + 6 chars from `secrets` (A–Z, 2–9, no ambiguous chars).
