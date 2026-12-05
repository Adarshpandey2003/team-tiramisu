# API contract (source of truth for frontend ↔ backend)

Types: `backend/app/{triage/schema.py, routing/models.py, cases/models.py, geo/models.py}` ⇄ `frontend/src/api/types.ts`.
JSON is snake_case on the wire. Times are ISO-8601 UTC strings; durations are minutes (float).
Backend on `:8000`, Vite on `:5173` proxies `/api` and `/ws`.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/api/health` | – | `{status, time, llm_provider, routing_provider, relay_store}` |
| GET | `/api/llm/health` | – | `LlmHealth` `{provider, model, is_local, ok, latency_ms, error?}` (cached ≤60 s, `?probe=1` forces a live call) |
| POST | `/api/llm/provider` | `{provider: "deepseek"\|"ollama"\|"mock"}` | `LlmHealth` — runtime switch for live A/B (P1) |
| GET | `/api/hospitals` | – | `Hospital[]`: the 14 handout centers (+ 10 cross-border extension hospitals only if `INCLUDE_EXTENSION_HOSPITALS=true`). New optional fields, see "Handout alignment" |
| GET | `/api/hospitals/units` | – | `Unit[]` `{id, name, base_lat, base_lng}` ambulance units (from `data/units.json`) |
| POST | `/api/routing/decide` | `DecideRequest` (new optional: `response_min`, `helicopter_available`, `profile`, `decision_mode`, `onset_known`) | `Decision` (new optional fields, see "Handout alignment") |
| GET | `/api/routing/geometry` | `?from_lat&from_lng&to=<hospital_id>` or `?from_hospital=<id>&to=<id>`; target may instead be a point: `to_lat&to_lng` (e.g. the incident); optional `steps=1` (turn-by-turn) | GeoJSON `Feature<LineString>` with `properties {source: "osrm"\|"straight", duration_min, distance_km}`; with `steps=1` also `{duration_s, distance_m, steps_available, fallback_reason, steps[]}`, see "Turn-by-turn navigation" |
| GET | `/api/region/grid` | `?race=7&lkw_minutes_ago=60&anticoagulants=false&profile=realistic` (`profile` optional) | `RegionGrid` = GeoJSON `FeatureCollection<Point, RegionCellProps>` + top-level `cell_size_deg`, `cell_size_lng_deg`, `routing_provider` (`matrix`\|`haversine`), `constants_version`, `time_profile`, `params {race, lkw_minutes_ago, anticoagulants}`. Ground transport, rule mode, scene phase |
| GET | `/api/region/scenarios` | `?all=1` (optional: all 208 cases), `?profile=` | `Scenario[]`: by default the 8 handout `SHOW-01..08` cases. `{id, name, description, lat, lng, race, lkw_minutes_ago, anticoagulants: null}` + optional handout fields, see "Scenarios" |
| GET | `/api/scenarios` | `?showcase=true\|false`, `?profile=` | `Scenario[]`: all 208 handout cases (SHOW first, then SYN-001..200). Never any ground-truth field |
| GET | `/api/scenarios/{case_id}` | `?profile=` | `Scenario` (404 unknown) |
| GET | `/api/scenarios/{case_id}/decision` | `?profile=target\|realistic&mode=rule\|expected&helicopter=true\|false` | `Decision` at the scene decision point for that case (helicopter = the case's availability unless `false`) |
| POST | `/api/triage/extract` | `ExtractRequest` | `ExtractResponse`. `extraction.location_text` = address as heard (English STT spelling); `extraction.location_query` = LLM's best guess of the real German address for geocoding ("am Katharina Magdeburg" → "Am Katharinenturm, Magdeburg"; ß/umlauts, house number + town if stated, `null` if no location) |
| GET | `/api/geo/search` | `?q=<free text>&limit=5` (q 2–200 chars, limit 1–10) | `GeoSearchResponse` `{query, candidates: [{label, lat, lng, precision: "exact"\|"street"\|"town", source: "photon"\|"nominatim"\|"gazetteer", score}]}` sorted best first (score 0–1; < ~0.6 = uncertain, let the dispatcher confirm). Send `location_query ?? location_text`. Photon → Nominatim fallback + offline gazetteer (`data/places_st.json`); a town named in `q` ranks hits in that town first. Network down or `GEOCODER=offline` → gazetteer only (town precision). See "Geocoding" below |
| GET | `/api/stt/health` | – | `SttHealth` `{available, loaded, model, device: "cuda"\|"cpu"\|null, compute_type: str\|null, language, error: str\|null}`. Never triggers a load. `available=false` = disabled/not installed/load failed (`error` says why); `loaded=false` while the model is still warming up. `error` may be set with `available=true` (e.g. CUDA failed → running on CPU) |
| POST | `/api/stt/transcribe` | multipart/form-data: `file` (audio chunk, 16 kHz mono 16-bit PCM WAV preferred, ~1–8 s; webm/ogg/mp3 via PyAV), optional `language` (`en`\|`de`\|`auto`, default `STT_LANGUAGE`), `prompt` (tail of the previous transcript, last 200 chars used), `hotwords` (comma/space separated extra words, e.g. street names) | `SttTranscribeResponse` `{text, segments: [{start, end, text}], language, duration_s, latency_ms, model, device, is_local: true}`. Empty/silent audio → `text: ""`, `segments: []` (200). 400 undecodable audio, 413 > 10 MB, 422 bad `language`, 503 `{detail}` if the model can't be loaded/is disabled. See "Speech-to-text" below |
| GET | `/api/cases` | `?unit_id=` optional | `Case[]`. Without `unit_id`: every case (dispatch view). With `unit_id`: only cases assigned to that unit (ambulance view, filtered server-side so other crews' addresses/callback numbers never reach the page) |
| GET | `/api/cases/{id}` | – | `Case` |
| POST | `/api/cases` | `CreateCaseRequest` (+ optional routing options, see "Case routing options") | `Case` (decision computed with `phase="dispatch"`; race unknown → treated as LVO-unknown) |
| PATCH | `/api/cases/{id}` | `UpdateCaseRequest` `{lkw_iso?, anticoagulants?, age?, location?, helicopter_available?, time_profile?, decision_mode?, response_min?}` | `Case`. Omitted key = unchanged, explicit `null` = reset to unknown (`location: null` → 422; empty body → 422). Re-decides with `phase="scene"` if a RACE score exists or status ≥ `on_scene`, else `phase="dispatch"`; updates `target_hospital_id`, never `prealert_hospital_id`; writes a `routing` ledger digest; emits `case.updated`. 409 if closed |
| POST | `/api/cases/{id}/dispatch` | `{unit_id}` | `Case` |
| POST | `/api/cases/{id}/race` | `RaceRequest` (+ optional routing options; non-null replaces the stored value) | `Case` (re-decides with `phase="scene"`) |
| POST | `/api/cases/{id}/prealert` | `{hospital_id?}` | `RelayRecord` (sealed for the hospital; old relay rows for this case are deleted = reroute). Sets `Case.prealert_hospital_id`. `eta_iso` = the matching strategy's drive time, else (manual reroute / no decision) `routing.service.drive_minutes()` with the active provider and speed factor |
| POST | `/api/cases/{id}/status` | `{event, at?}` | `Case` — crew / dispatch only (full Case incl. address/callback) |
| POST | `/api/cases/{id}/assistant` | `AssistantRequest` `{messages: {role: "user"\|"assistant", content}[], vitals?: {sugar?, spo2?, sys?, dia?}}`; the last turn is the crew's question | `AssistantReply` `{reply, suggestions, provider, model, is_local}`: `reply` is Markdown, `suggestions` are follow-up questions. The crew's case assistant, on the configured LLM: it explains this case, its routing and the stroke protocol, and never changes the decision. Messages and vitals are used for this answer only: never stored, never logged. 404 unknown case; 422 unless `messages` has 1–200 turns (only the last 20 are used) of 1–1000 chars and ends with a non-empty `user` turn. `provider: "rules"` (`is_local: true`) = deterministic fallback answered. See "Case assistant" below |
| GET | `/api/cases/{id}/assistant/context` | – | `AssistantContext` `{prompt_version, system_prompt, user_template, facts, suggestions_seed, context_turns, context_turn_chars, max_reply_chars, max_suggestions, max_suggestion_chars}`: the assistant prompt plus the same minimised deterministic `facts` (`build_facts()`) POST `/assistant` gives the LLM, for an **on-device model** (MedGemma on the crew phone, `react-native-tiramisu`). No address, callback number, coordinates, transcript, exact age or unit id. 404 unknown case. See "Case assistant" below |
| POST | `/api/cases/{id}/assistant/context` | `{vitals?: {sugar?, spo2?, sys?, dia?}}` | `AssistantContext` as GET, with the vitals' verdicts in `facts.vitals` (vitals in the body, never in the URL, so they stay out of access logs; used for this response only, never stored or logged). 422 out-of-range vitals |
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
- Pre-alert payload = `PrealertPayload` only (no name/address/phone/exact coordinates, **no age**: `age_band` is kept in the schema for compatibility but is always `null` since 2026-12-04; the handout data has no age, privacy by design). A PATCH/RACE after the pre-alert does not re-seal it: send the pre-alert again to update the hospital.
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

## Case assistant (`app/assistant`, 2026-12-04)
- Contract: `POST /api/cases/{id}/assistant` with `AssistantRequest {messages, vitals?}` → `AssistantReply {reply, suggestions, provider, model, is_local}` (backend models: `app/assistant/models.py`, mirrored in `types.ts`). `vitals` = `{sugar mg/dL, spo2 %, sys mmHg, dia mmHg}`, all optional, plausibility-checked (422 out of range).
- Golden rule: `app/assistant/facts.py` computes every fact in Python (RACE + items + LVO suspicion + `p_lvo`, last known well, minutes left in the 4.5 h lysis / 6 h / 24 h thrombectomy windows, blood thinners, both strategies' times and transport modes, explanation lines, flags, pre-alert target/sent, vital verdicts). The LLM (prompt `app/llm/prompts/assistant_v1.md`, JSON `{reply, suggestions}` via `complete_json`) only phrases them: ≤ ~120 words, explains the routing and never changes it or recommends another hospital/treatment, says when something is unknown. Only the last 10 turns (≤ 1000 chars each) go to the model.
- Thresholds (demo values, same as `frontend/mock/assistant.ts`): thrombolysis needs BP ≤ 185/110; above 220/120 lower it carefully per protocol; sugar < 60 mg/dL low (treat first, mimic), > 400 very high (mimic); SpO₂ < 94 % low.
- Fallback: provider `mock`, unavailable, timeout (the provider's `timeout_s`) or invalid JSON twice → deterministic rules (`app/assistant/rules.py`, a port of the mock: intents handover/pressure/sugar/thinners/race/lysis/hospital/help) answer with `provider: "rules"`, `model: "assistant-rules-v1"`, `is_local: true`.
- **Privacy:** minimised context. The LLM never gets `address_text`, `callback_number`, coordinates or location text, the call transcript, the exact age or the unit id. Questions, answers, vitals and facts are never stored (vitals are not written to the case) and never logged: logs carry provider, model and latency (and the exception type on fallback) only. DeepSeek is a non-EU cloud API: **development with synthetic data only**. Production = a local model (`LLM_PROVIDER=ollama`/`vllm`, `is_local: true`) with the same prompt, or the rules.
- **On-device model (2026-12-04):** the crew phone app (`react-native-tiramisu`, MedGemma 4B via llama.cpp/`llama.rn`) asks `POST /api/cases/{id}/assistant/context` (`{vitals?}`; `GET` without vitals), fills `user_template` (`{{facts}}` = the facts as JSON (the phone writes it compact, time-dependent keys last, so llama.cpp can reuse its prompt cache), `{{conversation}}` = the last `context_turns` turns, each capped at `context_turn_chars`), runs the model locally with `system_prompt` and parses `{reply, suggestions}` like `complete_json` (fences/prose tolerated, reply capped at `max_reply_chars`, ≤ `max_suggestions` suggestions). If the model is not loaded or fails, the phone falls back to `POST /assistant`. Facts stay deterministic and server-computed; the phone never stores or logs the chat.
- Long chats are fine: the backend keeps the most recent 20 turns (the model sees the last 10); only more than 200 turns in one request are rejected. Replies are capped at 1000 chars so they can be sent back as turns.

## Turn-by-turn navigation (`GET /api/routing/geometry?steps=1`, 2026-12-04, additive)
- For the crew app's "Start driving" view (`react-native-tiramisu`). Without `steps` the response is unchanged. Origin = `from_lat&from_lng` (the phone's live GPS, so the app reroutes by calling again from where it is) or `from_hospital`; target = `to=<hospital_id>` or `to_lat&to_lng`. Neither target → 422.
- `steps=1` asks public OSRM with `steps=true&overview=full&geometries=geojson`: `geometry` is the full-resolution road polyline and `properties` gain `duration_s`, `distance_m`, `steps_available: true`, `fallback_reason: null` and `steps: NavStep[]`, one per maneuver of the route (first = `depart`, last = `arrive`):
  `{instruction, type, modifier, exit, name, distance_m, duration_s, location: [lng, lat], bearing_after}`. `type`/`modifier` are OSRM's maneuver type (`depart`, `turn`, `new name`, `continue`, `merge`, `on ramp`, `off ramp`, `fork`, `end of road`, `roundabout`, `rotary`, `roundabout turn`, `exit roundabout`, `arrive`, …) and modifier (`left`, `slight right`, `uturn`, …, or `null`); `exit` = roundabout exit number or `null`; `name` = road name (`"Name (ref)"`, may be `""`); `location` = where the maneuver happens; `distance_m`/`duration_s` = the stretch *after* the maneuver up to the next one. `instruction` is English, built in Python (`app/routing/instructions.py`): "Head north on Ernst-Reuter-Allee", "Turn right onto Breiter Weg", "At the roundabout, take the 2nd exit onto Leipziger Straße", "You have arrived at Klinikum Magdeburg" (hospital `short_name`; a point target says "your destination").
- OSRM unreachable (3 s timeout, 60 s circuit breaker): `source: "straight"`, a 2-point line, `steps_available: false`, `steps: []`, `fallback_reason: "Road routing (OSRM) unreachable: straight line, no turn-by-turn"`.
- **Privacy:** positions are used for this request only, never stored and never logged: the uvicorn access line for `/api/routing/geometry` is redacted to `?<redacted>` and httpx's request line for OSRM to `/driving/<redacted>`. The public OSRM demo server is a third party: synthetic/demo positions only; production = self-hosted OSRM (`OSRM_PUBLIC_URL`).

## Demo IDs
Units: `RTW-MD-1` (Magdeburg), `RTW-SAW-1` (Salzwedel), `RTW-HAL-1` (Halle), `RTW-WR-1` (Wernigerode).
Case ids: `TIB-` + 6 chars from `secrets` (A–Z, 2–9, no ambiguous chars).

## Handout alignment (2026-12-04)
Source: official challenge handout, copied to `backend/data/handouts/` (see `SOURCE.md`). All new fields are **optional and
additive**; existing clients keep working.

**Hospitals** (`Hospital`): ids are the handout `code`s: `UKH, BGH, MMH, UKMD, KMD, BBG, NMB, WR, WOB, DE, GA, HDL, HE, SDL`
(old `HZW` -> `WR`, `DES` -> `DE`). Thrombectomy hubs: UKH, BGH, MMH, UKMD, KMD, DE (Bernburg is NOT a hub). `verified=true`
for all 14. `level` is `supraregional | regional | network` (network = not on the DSG list). New optional fields:
`short_name, su_level, dsg_certified, comprehensive_certificate, thrombectomy_basis, monitoring_beds, verified_note,
extension` (`extension=true` only for the cross-border hospitals of `data/hospitals_extension.json`: UEL, LG, BS, NDH, UKL,
SGL, UKJ, GER, NRP, POT, `verified=false`, off by default via `INCLUDE_EXTENSION_HOSPITALS`).

**DecideRequest** (new, optional):

| Field | Default | Meaning |
|---|---|---|
| `response_min` | profile default (target 10, realistic 15) | call -> ambulance on scene; used in `phase="dispatch"` only |
| `helicopter_available` | `false` | consider air per leg: 10 min dispatch/liftoff + km / 220 km/h + 5 min landing; flies only if >= 10 min faster than the best road option |
| `profile` | `TIME_PROFILE` (`realistic`) | `target` \| `realistic` time profile (`data/time_profiles.yaml`) |
| `decision_mode` | `DECISION_MODE` (`rule`) | `rule` (RACE >= 5 + 30 min needle-delay cap) \| `expected` (minimise p_lvo*groin + (1-p_lvo)*needle) |
| `onset_known` | `null` | `false` = wake-up/unwitnessed; `lkw_minutes_ago` is then the last-known-well (wording + flag only; windows always use it) |

**StrategyResult** (new, optional): `transport_mode` (`ground`\|`air`, first leg; `drive_to_first_min` is in that mode),
`transfer_mode` (SU -> hub leg), `ground_drive_to_first_min` (road time for comparison), `expected_treatment_min`
(p_lvo*groin + (1-p_lvo)*needle), `thrombectomy_window` (`standard` <= 6 h \| `late` <= 24 h, needs advanced imaging \|
`closed`; `null` if LKW unknown). Geometry features carry `properties.mode`; air legs are straight lines.

**Decision** (new, optional): `p_lvo` (0-1, `null` without RACE), `decision_mode`, `time_profile`, `helicopter_available`,
`recommended_transport_mode`, `flags: string[]` (`onset_unknown_using_last_known_well`, `lysis_window_closed`,
`late_window_requires_advanced_imaging`, `thrombectomy_window_closed`, `anticoagulated_no_lysis`).
`constants_version` is now `"<profile>:<sha256(time_profiles.yaml)[:12]>"`, e.g. `realistic:b96e53986ca0`.

**Scenarios** (`Scenario`): `id` = handout `case_id` (`SHOW-01`, ...), `name` = `"SHOW-01: <title>"`, `description` = handout
`story`, `race` = `race_score`, `anticoagulants` = `null` (not in the handout), `lkw_minutes_ago` = minutes since last-known-well
**at the scene decision point** = `last_known_well_to_call_min + ambulance_response_min + on_scene_min(profile)` (realistic
+20, target +15), so it can be sent straight to `/api/routing/decide` with `phase="scene"`. Additive fields:
`showcase, helicopter_available, daylight, weather, response_min, call_time, onset_known, onset_to_call_min,
lkw_to_call_min, race_items {facial, arm, leg, gaze, aphasia, agnosia}, weak_side, nearest_town, phase ("scene"),
time_profile`. Ground truth (`ground-truth.csv`) is never served and never read by routing code; it is for scoring only.
Python helper for evaluations: `app.routing.scenarios.decide_for_scenario(row_or_case_id, profile, mode, phase, helicopter)`.

## Frontend follow-ups (backend is ready; frontend owned by the teammate)
1. **Types** (`frontend/src/api/types.ts`, `client.ts`): add the optional fields above to `Hospital`, `DecideRequest`,
   `StrategyResult`, `Decision`, `Scenario`; `Scenario.anticoagulants` is now `boolean | null`; `PrealertPayload.age_band`
   is always `null`.
2. **StrategyCompare**: show the transport mode per leg (helicopter / road) from `transport_mode` / `transfer_mode`,
   `ground_drive_to_first_min` as "by road X min", and `thrombectomy_window = "late"` / `flags` as a warning
   ("late window: advanced imaging required").
3. **p_lvo display** next to RACE (e.g. "RACE 7, LVO probability ~51 %"), plus `expected_treatment_min` when
   `decision_mode = "expected"`.
4. **Profile + mode switch** (Region page and StrategyCompare): `profile` target/realistic, `decision_mode` rule/expected,
   passed to `/api/routing/decide` and `/api/region/grid?profile=`.
5. **Scenario loader** in Dispatch/Ambulance: list `GET /api/region/scenarios` (8 SHOW cases; `?all=1` for 208), prefill
   location, RACE items (`race_items`, `weak_side` -> `hemiparesis_side`), LKW, `helicopter_available`, `response_min`.
   ScenarioList: show `helicopter_available` / `daylight` / `weather` and a wake-up badge (`onset_known=false`).
6. **Helicopter toggle** in the Ambulance view (daylight, no fog/snow, free): send `helicopter_available` with decide,
   and with `POST /api/cases/{id}/race` or `PATCH /api/cases/{id}` in the case flow (see "Case routing options").
7. **Hospital ids changed**: `HZW` -> `WR`, `DES` -> `DE`; LG/UEL etc. only exist with the extension flag. Demo hospital tab:
   use e.g. `/hospital/KMD` (`backend/keys/KMD.key`); frontend unit tests still use `UEL`/`LG` mock data (fine as mocks).
8. **Hospital AlertDetail**: hide the "Age band" row (always null).
9. **Salzwedel demo replay**: with the handout hospital set, a ground-only RACE 7 case at Salzwedel now recommends
   Gardelegen in rule mode (needle delay 39 min > 30). It goes direct to Klinikum Magdeburg with the helicopter or in
   `expected` mode. See docs/scenario-numbers.md.
10. **Case routing options** (backend ready 2026-12-04): add the four optional fields `helicopter_available`,
    `time_profile`, `decision_mode`, `response_min` to `Case`, `CreateCaseRequest`, `RaceRequest` and `UpdateCaseRequest`
    in `types.ts`. The scenario loader (item 5) can then create a case with the SHOW case's `helicopter_available` and
    `response_min` (and the chosen profile/mode) so the live demo reproduces docs/scenario-numbers.md / docs/evaluation.md.
    Optional UI: profile/mode/helicopter switches on the Ambulance page that PATCH the case.

## Case routing options (2026-12-04, optional, additive)

`Case`, `CreateCaseRequest`, `RaceRequest` and `UpdateCaseRequest` accept four optional fields (backend:
`app/cases/models.py` `RoutingOptions`). They are stored on the case and passed to every re-decide:

| Field | Default (`null`) | Passed as |
|---|---|---|
| `helicopter_available` | no helicopter | `DecideRequest.helicopter_available` |
| `time_profile` | `TIME_PROFILE` (`realistic`) | `DecideRequest.profile` (`target` \| `realistic`) |
| `decision_mode` | `DECISION_MODE` (`rule`) | `DecideRequest.decision_mode` (`rule` \| `expected`) |
| `response_min` (>= 0) | profile default (10 / 15) | `DecideRequest.response_min` (dispatch phase only) |

Semantics: `POST /api/cases` stores what is sent. `POST /race`: a non-null value replaces the stored one, omitted/null =
unchanged (same as `lkw_iso`/`anticoagulants` there). `PATCH`: omitted = unchanged, explicit `null` = back to the server
default. Invalid values -> 422. The options never enter the sealed pre-alert. Old clients that omit them get exactly the
previous behaviour (ground only, server defaults).
