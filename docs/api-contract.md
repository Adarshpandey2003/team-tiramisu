# API contract (source of truth for frontend ↔ backend)

Types: `backend/app/{triage/schema.py, routing/models.py, cases/models.py, geo/models.py}` ⇄ `frontend/src/api/types.ts`.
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
| GET | `/api/region/grid` | `?race=7&lkw_minutes_ago=60&anticoagulants=false` | `RegionGrid` = GeoJSON `FeatureCollection<Point, RegionCellProps>` + top-level `cell_size_deg`, `cell_size_lng_deg`, `routing_provider` (`matrix`\|`haversine`), `constants_version`, `params {race, lkw_minutes_ago, anticoagulants}` |
| GET | `/api/region/scenarios` | – | `Scenario[]` `{id, name, description, lat, lng, race, lkw_minutes_ago, anticoagulants}` (Salzwedel pitch scenario first) |
| POST | `/api/triage/extract` | `ExtractRequest` | `ExtractResponse`. `extraction.location_text` = address as heard (English STT spelling); `extraction.location_query` = LLM's best guess of the real German address for geocoding ("am Katharina Magdeburg" → "Am Katharinenturm, Magdeburg"; ß/umlauts, house number + town if stated, `null` if no location) |
| GET | `/api/geo/search` | `?q=<free text>&limit=5` (q 2–200 chars, limit 1–10) | `GeoSearchResponse` `{query, candidates: [{label, lat, lng, precision: "exact"\|"street"\|"town", source: "photon"\|"nominatim"\|"gazetteer", score}]}` sorted best first (score 0–1; < ~0.6 = uncertain, let the dispatcher confirm). Send `location_query ?? location_text`. Photon → Nominatim fallback + offline gazetteer (`data/places_st.json`); a town named in `q` ranks hits in that town first. Network down or `GEOCODER=offline` → gazetteer only (town precision). See "Geocoding" below |
| GET | `/api/stt/health` | – | `SttHealth` `{available, loaded, model, device: "cuda"\|"cpu"\|null, compute_type: str\|null, language, error: str\|null}`. Never triggers a load. `available=false` = disabled/not installed/load failed (`error` says why); `loaded=false` while the model is still warming up. `error` may be set with `available=true` (e.g. CUDA failed → running on CPU) |
| POST | `/api/stt/transcribe` | multipart/form-data: `file` (audio chunk, 16 kHz mono 16-bit PCM WAV preferred, ~1–8 s; webm/ogg/mp3 via PyAV), optional `language` (`en`\|`de`\|`auto`, default `STT_LANGUAGE`), `prompt` (tail of the previous transcript, last 200 chars used), `hotwords` (comma/space separated extra words, e.g. street names) | `SttTranscribeResponse` `{text, segments: [{start, end, text}], language, duration_s, latency_ms, model, device, is_local: true}`. Empty/silent audio → `text: ""`, `segments: []` (200). 400 undecodable audio, 413 > 10 MB, 422 bad `language`, 503 `{detail}` if the model can't be loaded/is disabled. See "Speech-to-text" below |
| GET | `/api/cases` | `?unit_id=` optional | `Case[]`. Without `unit_id`: every case (dispatch view). With `unit_id`: only cases assigned to that unit (ambulance view, filtered server-side so other crews' addresses/callback numbers never reach the page) |
| GET | `/api/cases/{id}` | – | `Case` |
| POST | `/api/cases` | `CreateCaseRequest` | `Case` (decision computed with `phase="dispatch"`; race unknown → treated as LVO-unknown) |
| PATCH | `/api/cases/{id}` | `UpdateCaseRequest` `{lkw_iso?, anticoagulants?, age?, location?}` | `Case`. Omitted key = unchanged, explicit `null` = reset to unknown (`location: null` → 422; empty body → 422). Re-decides with `phase="scene"` if a RACE score exists or status ≥ `on_scene`, else `phase="dispatch"`; updates `target_hospital_id`, never `prealert_hospital_id`; writes a `routing` ledger digest; emits `case.updated`. 409 if closed |
| POST | `/api/cases/{id}/dispatch` | `{unit_id}` | `Case` |
| POST | `/api/cases/{id}/race` | `RaceRequest` | `Case` (re-decides with `phase="scene"`) |
| POST | `/api/cases/{id}/prealert` | `{hospital_id?}` | `RelayRecord` (sealed for the hospital; old relay rows for this case are deleted = reroute). Sets `Case.prealert_hospital_id`. `eta_iso` = the matching strategy's drive time, else (manual reroute / no decision) `routing.service.drive_minutes()` with the active provider and speed factor |
| POST | `/api/cases/{id}/status` | `{event, at?}` | `Case` — crew / dispatch only (full Case incl. address/callback) |
| DELETE | `/api/cases/{id}` | – | `{deleted: true, case_id, erased: {case: bool, relay_rows: int, salts: int}}` |
| GET | `/api/prealerts` | `?hospital_id=` optional | `RelayRecord[]` — ciphertext only; every hospital sees all rows but can open only its own |
| POST | `/api/prealerts/{case_id}/status` | `HospitalStatusRequest` `{hospital_id, event: "arrived"\|"needle"\|"groin", at?}` | `HospitalStatusResponse` `{case_id, event, at, digest}` only — never the Case. 403 unless `hospital_id == case.prealert_hospital_id`; 404 unknown case; 409 closed. Same side effects as the crew endpoint (timestamp, forward-only status, ledger digest, WS `status.changed`) |
| GET | `/api/prealerts/pubkeys` | – | `{hospital_id: public_key_b64}` |
| GET | `/api/prealerts/ledger` | – | `LedgerEntry[]` `{event: "alarm"\|"routing"\|"prealert"\|"arrival"\|"needle"\|"groin", digest, ts}` — salted SHA-256 digests only (simulated public ledger; Hedera stretch) |
| WS | `/ws/{role}/{id}` | role ∈ dispatch, ambulance, hospital, region | stream of `WsEvent` |

## WebSocket fan-out (privacy-aware)
Envelope: `WsEvent {type, case_id, data, ts}`. On connect the server sends `{type:"hello"}`.
- `dispatch/*`, `region/*`: every event; `data.case` = full `Case`.
- `ambulance/{unit_id}`: `case.*` / `status.changed` events only for cases with `unit_id == {unit_id}`; `data.case` = full `Case` (crew needs address + callback).
- `hospital/{hospital_id}`: `prealert.new` / `prealert.deleted` with `data.record` = `RelayRecord` (ciphertext, sent to ALL hospitals so others visibly see 🔒); `status.changed` with `data = {event, at}` only and only to the hospital(s) holding a relay row or `prealert_hospital_id` for the case; `case.deleted` with only `case_id`. Never plaintext case data (`case.updated` from RACE/PATCH is not sent to hospitals).
- `case.updated` is emitted by `POST /race` and `PATCH /api/cases/{id}`; `status.changed` by both status endpoints (crew and hospital).

## Privacy model
- Hospital X25519 keypairs: `scripts/gen_keys.py` → `backend/data/hospital_pubkeys.json` (public, committed) and `backend/keys/<ID>.key` (secret, base64, git-ignored). The server never reads secret keys.
- Seal: PyNaCl `SealedBox(pk).encrypt(json)` == libsodium `crypto_box_seal`; browser opens with `crypto_box_seal_open(ct, pk, sk)`.
- Pre-alert payload = `PrealertPayload` only (no name/address/phone/exact coordinates). A PATCH/RACE after the pre-alert does not re-seal it: send the pre-alert again to update the hospital.
- `Case.target_hospital_id` = current recommendation (follows every re-decide); `Case.prealert_hospital_id` = the hospital the pre-alert was sealed for (set by pre-alert/reroute only, gone with the case on erasure). Hospital status rights and `status.changed` fan-out use `prealert_hospital_id`.
- Minimisation per role: ambulance pages call `GET /api/cases?unit_id=<own unit>`; the hospital page uses `POST /api/prealerts/{case_id}/status` (minimal response), never `/api/cases/*`.
- Prototype limitation: `unit_id` / `hospital_id` are self-asserted (no authentication). The filters and the 403 enforce data minimisation per role, not access control; production needs per-unit/per-hospital auth (e.g. mTLS or signed tokens).
- Erasure: `DELETE /api/cases/{id}` removes the case, relay rows and digest salts → digests become unlinkable.

## Geocoding (`app/geo`)
- `GEOCODER=online` (default): Photon (`photon.komoot.io`, typo tolerant, bbox Saxony-Anhalt + neighbours, biased to the town named in the query) → Nominatim (`countrycodes=de`, viewbox, ≤1 req/s) if Photon fails or finds nothing; 4 s timeouts; in-process LRU cache (outages are not cached). If `<X>straße` finds nothing, one retry with the stem / without the leading preposition.
- `GEOCODER=offline`: only the bundled gazetteer (2,466 Saxony-Anhalt cities/towns/villages/suburbs + Uelzen, Lüneburg, Leipzig, Braunschweig, Wolfsburg; OSM/ODbL, built once by `scripts/build_gazetteer.py`). Fuzzy matching handles umlauts/ß (`Koethen`, `Kothen` → Köthen) and typos (`Magdeburgh`, `Salzwedl`). Precision is always `town`.
- **Privacy:** an address is personal data. Photon and Nominatim are third-party public services, so `online` is for **development with synthetic addresses only**. Production = self-hosted Photon/Nominatim (same APIs, change the URLs in `app/geo/online.py`) or `GEOCODER=offline`, which keeps everything local at town precision. The query text is never logged: app logs carry provider, latency and result count only; the uvicorn access line for `/api/geo/*` and httpx's request line for the geocoder hosts are redacted to `?<redacted>`.

## Speech-to-text (`app/stt`, local Whisper)
- Model: faster-whisper (CTranslate2) + Whisper `large-v3-turbo` on the dispatch PC: GPU (`int8_float16`) if CUDA works, else CPU (`int8`). Loaded once; warmed in a background thread at backend startup (first start downloads ~1.6 GB to the Hugging Face cache). Requests before it's ready wait for the load; one inference at a time (GPU lock).
- Decoding: VAD filter on (silence → no segments), `condition_on_previous_text=false`, beam size `WHISPER_BEAM_SIZE` (1). `prompt` → Whisper `initial_prompt` (context across chunks); `hotwords` → request words first, then ~40 default place names (all hospital towns + the biggest Saxony-Anhalt towns from `data/places_st.json`), capped to Whisper's prompt budget.
- Send each chunk once; the response `text` is final for that chunk (no interim results). `latency_ms` = server-side decode + transcription time.
- **Privacy:** audio is processed **locally on the dispatch PC**, in memory only, and **never stored** (no temp files) and never sent to a third party. Transcript text, prompts, hotwords and audio are never logged: logs carry audio duration, latency, device and segment count only.

## Demo IDs
Units: `RTW-MD-1` (Magdeburg), `RTW-SAW-1` (Salzwedel), `RTW-HAL-1` (Halle), `RTW-WR-1` (Wernigerode).
Case ids: `TIB-` + 6 chars from `secrets` (A–Z, 2–9, no ambiguous chars).
