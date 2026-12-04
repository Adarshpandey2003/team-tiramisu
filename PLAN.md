# Time Is Brain: build plan (frontend, backend, model), coding on Windows

## 0. Context

**Challenge** (Universitätsmedizin Magdeburg, MedTech & More Hackathon, 3–5 Dec 2026): build an interactive tool that simulates the prehospital stroke chain for Saxony-Anhalt. *For any incident location and stroke severity, it shows which routing gets the patient to the right treatment fastest:* nearest stroke unit, or a distant thrombectomy center. The organisers already have a severity score app in the ambulance and a hospital alert. **The missing piece is the routing decision aid.** GDPR is part of the goal: the hospital alert must be readable **only by the receiving hospital** and **erasable**. The stretch goal is salted hash digests on a public ledger (Hedera).

**Judged deliverables:** a working prototype, a pitch showing minutes saved in ≥1 realistic scenario, and a short privacy note.

**Team decisions:**
- Build everything **from scratch**. There is no access to the demo's code. We re-implement the RACE score ourselves and keep its alert shape (`patientId, score, targetClinic, lat, lng`) for familiarity.
- **Start tonight; nothing waits for the mentor or the organisers' materials.** Hospital list and time constants start from public sources and configurable defaults (§6). Swap them for the organisers' data when it arrives.
- **Model is plug-and-play:** DeepSeek API now → Ollama `gemma3n:e4b` once local serving is ready → fine-tuned model later. Switching is **config only**.
- You code on **Windows**: all scripts in Python (no bash), PowerShell commands.
- **Only install Python, Node and Ollama.** Routing uses a travel-time matrix precomputed once from the public OSRM server and saved as JSON in the repo (§3). Storage starts in memory; a hosted Supabase project (EU region) is optional.

**Users:** Call taker (Dispatch) · Paramedics (Ambulance) · Hospital. A 4th **Region** view is for the judges.

---

## 1. Architecture

```
React + Vite + Tailwind (TS)                FastAPI (Python 3.12)
┌───────────────────────────┐   REST + WS   ┌──────────────────────────────────────────┐
│ /dispatch                 │◀────────────▶│ api/       routers (cases, triage, routing)│
│   stt/ (plug-and-play):   │  transcript   │ llm/       ◀── PLUG-AND-PLAY PROVIDERS ──▶ │──▶ DeepSeek API (dev, now)
│   browser Web Speech API  │  text only    │ triage/    schema + extractor + checklist  │──▶ Ollama gemma3n:e4b (local)
│   | scripted replay       │               │ routing/   provider + decision engine      │──▶ vLLM / fine-tuned (later)
│   | whisper upload (P2)   │               │ privacy/   sealed box, digests, relay store│──▶ precomputed matrix (JSON) | public OSRM | haversine
│ /ambulance/:unitId        │               │ realtime/  WebSocket hub                   │──▶ memory | Supabase (hosted, EU)
│ /hospital/:hospitalId     │               │ stt/       whisper (optional, P2)          │
│ /region                   │               └──────────────────────────────────────────┘
└───────────────────────────┘
  libsodium: decrypt in the hospital browser only
```

**Golden rule (clinical safety + explainability):** the LLM only **extracts** fields from the call and phrases the next question. The RACE score, the missing-field checklist and the **routing decision are deterministic Python**. Every recommendation comes with a human-readable "why".

---

## 2. Plug-and-play model layer

All three backends speak the **OpenAI-compatible Chat Completions API**, so one implementation covers them. Only `.env` changes.

```ini
# backend/.env  (pick one block; never commit this file)
LLM_PROVIDER=deepseek            # deepseek | ollama | vllm | mock
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=deepseek-chat
LLM_API_KEY=sk-...
LLM_JSON_MODE=json_object        # json_schema | json_object | none
LLM_TIMEOUT_S=20

# LLM_PROVIDER=ollama
# LLM_BASE_URL=http://localhost:11434/v1
# LLM_MODEL=gemma3n:e4b
# LLM_API_KEY=ollama             # any non-empty string
# LLM_JSON_MODE=json_schema      # fall back to json_object if your Ollama version rejects it

# LLM_PROVIDER=vllm              # Databricks / fine-tuned later
# LLM_BASE_URL=https://<host>/v1
# LLM_MODEL=tib-gemma3n
```

**Files in `backend/app/llm/`:**
- `base.py`: the interface the rest of the app depends on
  ```python
  class LLMProvider(Protocol):
      name: str; model: str; is_local: bool
      async def complete_json(self, system: str, user: str, schema: type[BaseModel]) -> BaseModel: ...
      async def health(self) -> dict: ...
  ```
- `openai_compat.py`: `OpenAICompatProvider` (uses the `openai` SDK with `base_url`).
  - `json_schema` mode → `response_format={"type":"json_schema", ...}`. `json_object` mode → `{"type":"json_object"}`, with the schema and an example pasted into the prompt (DeepSeek requires the word "json" in the prompt).
  - Always **validate with Pydantic**. On failure, **retry once**, sending the validation error back to the model.
- `mock.py`: `MockProvider` returns fixtures from `tests/fixtures/` (offline frontend dev, unit tests, demo safety net).
- `factory.py`: `get_provider()` reads settings and returns a provider. A FastAPI dependency injects it, so nothing else imports a concrete provider.
- `prompts/extract_v1.md`: versioned prompt file. Never hard-code prompts in Python.
- `prompts/assistant_v1.md` *(to do)*: the crew's case assistant (`POST /api/cases/{id}/assistant`). Same provider; context = the case, its decision and the vitals sent with the question. It explains and never decides, and the routing stays with the deterministic engine. Answers are Markdown with up to 2 follow-up questions; the dev mock (`frontend/mock/assistant.ts`) shows the expected answers.

**Extras that make swapping visible and safe:**
- `GET /api/llm/health` → `{provider, model, is_local, latency_ms}`. The UI shows a badge: 🟢 "gemma3n:e4b · local" or 🟠 "deepseek-chat · cloud · dev only".
- *(P1)* `POST /api/admin/llm` {provider} switches at runtime, for a live A/B during the demo.
- `eval/run_eval.py --provider deepseek|ollama|vllm|mock` runs the same synthetic transcripts and prints field accuracy, JSON-valid % and latency. That one table compares DeepSeek vs Gemma 3n vs fine-tuned.
- **Logging:** provider, model and latency only. Never log transcripts.

**Privacy note on DeepSeek:** it is a third-party cloud API outside the EU. Use it **only during development with synthetic data**. The demo and the privacy note use local Ollama. The UI badge makes this explicit.

### Speech-to-text: also plug-and-play, in the browser (`frontend/src/stt/`)
The backend only ever receives **text**. Speech-to-text lives in the React app behind one interface:
```ts
interface SttProvider {
  name: string; isLocal: boolean
  start(onText: (t: { text: string; final: boolean }) => void): Promise<void>
  stop(): void
}
```
- `browserSpeech.ts` (**default, P0**): Web Speech API (`window.SpeechRecognition || window.webkitSpeechRecognition`).
  - Settings: `lang="de-DE"`, `continuous=true`, `interimResults=true`.
  - **Auto-restart in `onend`**, because Chrome stops after silence or about a minute.
  - If `processLocally` / on-device German is available in your Chrome, enable it and set `isLocal=true`. Otherwise the audio goes to Google/Microsoft: dev only, synthetic calls, and the badge says "cloud".
  - Works in Chrome/Edge (not Firefox), on `localhost` or HTTPS.
- `scriptedReplay.ts` (**P0 demo fallback**): streams a prepared synthetic German call transcript word by word, at speaking pace. It's deterministic, works offline and needs no mic, so it's the safest way to run the live demo. (The Web Speech API can't transcribe an audio file, only the mic.)
- `whisperUpload.ts` (*P2*): records mic chunks with `MediaRecorder` and sends them to `POST /api/stt/transcribe`, where the backend runs `faster-whisper` (`language="de"`). This is the fully local option for the privacy story.
- `STT_PROVIDER` comes from `VITE_STT_PROVIDER` or a dropdown in the Dispatch UI. Final segments are appended to the transcript, and the transcript goes to `/api/triage/extract`, debounced (~3–4 s or on each final segment).
- **Privacy note:** dev = browser cloud speech + DeepSeek (synthetic data only). Production = on-device browser speech or local Whisper + local Gemma, so no audio or transcript leaves the dispatch center.

**Fine-tuning later (optional):** generate synthetic German call transcripts with labels. Generate the case first, then the dialogue, so the labels are correct by construction; DeepSeek is fine for this because the data is synthetic. LoRA-tune Gemma 3n E4B on the Databricks RTX 6000 (Unsloth / TRL). Then serve it either as GGUF → `ollama create tib-gemma3n` or via Databricks. **It plugs in by changing `LLM_MODEL`**, and `eval/run_eval.py` produces the before/after numbers.

---

## 3. Backend (FastAPI)

### Shared schemas (`backend/app/triage/schema.py`, Pydantic)
```python
class StrokeSigns(BaseModel):
    face: bool|None; arm: bool|None; leg: bool|None; speech: bool|None
    gaze: bool|None; vision: bool|None; neglect: bool|None
class TriageExtraction(BaseModel):
    stroke_signs: StrokeSigns
    last_known_well: str|None          # ISO time or relative phrase, normalised in Python
    onset_witnessed: bool|None
    wake_up_stroke: bool|None
    age: int|None
    anticoagulants: bool|None
    stroke_mimic_hints: list[str] = [] # hypoglycaemia, seizure, migraine…
    location_text: str|None
    suggested_next_question: str|None  # German, phrased by the LLM
```
`triage/checklist.py` (deterministic) turns null fields into an ordered "ask next" list. Priority: location → symptom onset / last-known-well → FAST signs → anticoagulants → age.

### Routing (`backend/app/routing/`)
**Idea:** the decision only needs drive times *incident → each hospital* and *hospital → hospital*. Precompute these **once** for a grid over the region and ship them as JSON. At runtime everything is a local lookup.

- `scripts/precompute_matrix.py` (run once, ~1–2 min):
  1. Build a ~3 km grid over Saxony-Anhalt (bbox ≈ lat 50.9–53.1, lng 10.5–13.3), clipped to a public state-boundary GeoJSON. That's ≈ 2,300 points.
  2. Call the public OSRM **table** API (`router.project-osrm.org/table/v1/driving/...`) in chunks of ≤ 100 coordinates (e.g. 85 grid points + all hospitals). Throttle to ≤ 1 request/s and send a generic User-Agent. That's about 30 requests in total.
  3. Make one extra request for the **hospital × hospital** transfer matrix.
  4. Save `data/travel_matrix.json` (`grid_points`, `hospital_ids`, `durations_s[point][hospital]`, `transfer_s[h][h]`) and commit it. The app then needs no network for routing.
  - The public server covers all of Europe, so **cross-border hospitals (Uelzen, Leipzig) work out of the box**.
  - Fallback if the public server is down: OpenRouteService matrix API (free key, same output format).
- `provider.py`: interface `durations_to_hospitals(lat, lng) -> {hospital_id: seconds}`, `transfer(h1, h2)` and `route_geometry(a, b) -> GeoJSON | None`. Implementations, set by `ROUTING_PROVIDER` in `.env`:
  - `matrix` (**default**): nearest grid point(s) from the JSON (inverse-distance blend of the 4 nearest) plus a small haversine leg from the click to the grid point at ~40 km/h. Offline and instant.
  - `osrm_public`: live exact times for a single case. Used **only for route polylines on the map** and an optional "exact" check in the demo.
  - `haversine`: distance × 1.3 detour ÷ 70 km/h, for unit tests and full offline mode.
- **Privacy:** the routing *decision* runs locally on the matrix, so incident coordinates never leave the system. Map polylines call the public server with synthetic demo locations only; in production you would self-host a routing engine.
- `engine.py`: decision engine, pure functions, fully unit-tested:
  - **A. Nearest stroke unit, then transfer (drip-and-ship).** needle = drive to nearest SU + DTN. groin = drive to SU + DIDO + transfer drive to TC + transfer overhead + DTG at TC.
  - **B. Direct to thrombectomy center (mothership).** needle = drive to TC + DTN. groin = drive to TC + DTG.
  - **Rule:**
    - RACE < 5 → A (fastest needle).
    - RACE ≥ 5 → B if (groin saved > 0 **and** extra needle delay ≤ `MAX_NEEDLE_DELAY_MIN`), **or** if thrombolysis isn't possible (outside 4.5 h, or anticoagulated).
    - Output both strategies, the recommendation, minutes saved, and `explanation: list[str]`.
  - **Baseline for the pitch:** "always nearest hospital" vs our recommendation.
- `config.py`: all time constants (§6) live here, editable without code changes (YAML or env).

### Privacy (`backend/app/privacy/`)
- `keys.py` + `scripts/gen_keys.py`: X25519 keypair per hospital. Public keys go in `data/hospital_pubkeys.json`. Secret keys go to `keys/<id>.key` and are handed to the hospital screen (loaded via file picker, kept in `sessionStorage`). **The server never stores secret keys.**
- `seal.py`: PyNaCl `SealedBox(pubkey).encrypt(json)`. This is the same `crypto_box_seal` format as `libsodium-wrappers` in the browser.
- **Pre-alert payload (minimised):** `{case_id, race, lvo_suspected, last_known_well, anticoagulants, age_band, eta, strategy}`. No name, address or phone. Paramedics (not hospitals) get the address and callback number.
- `relay.py`: `RELAY_STORE=memory|supabase` (start with `memory`; optionally a hosted Supabase project in the EU region). Rows: `case_id, target_hospital, ciphertext, created_at, expires_at`. `DELETE /api/cases/{id}` erases the ciphertext and the salts. On reroute, re-encrypt for the new hospital and delete the old row.
- `digest.py` *(P2, Hedera)*: `sha256(salt ‖ canonical_json(event))` for alarm, routing, arrival and treatment. The salt stays off-chain and is deleted on erasure.

### API
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health`, `/api/llm/health` | status + active model badge |
| GET | `/api/hospitals` | list (no keys) |
| POST | `/api/triage/extract` | `{transcript}` → `{extraction, ask_next[], provider}` |
| POST | `/api/stt/transcribe` | audio chunk → text *(P2, only for the `whisper` STT provider)* |
| POST | `/api/routing/decide` | `{lat,lng,race?,lkw?,anticoagulants?}` → strategies + recommendation + route GeoJSON + explanation |
| GET | `/api/region/grid?race=7` | heatmap GeoJSON, computed from `travel_matrix.json` by the engine (cached per RACE value) |
| GET | `/api/routing/geometry?from=lat,lng&to=hospital_id` | route polyline for the map (public OSRM; returns a straight line if offline) |
| POST | `/api/cases` | dispatch creates a case → `case_id` (random, not guessable) |
| POST | `/api/cases/{id}/dispatch` | assign ambulance unit |
| POST | `/api/cases/{id}/race` | paramedic RACE items → score → re-decide |
| POST | `/api/cases/{id}/prealert` | encrypt for target hospital → relay → broadcast |
| POST | `/api/cases/{id}/status` | arrived / needle / groin timestamps |
| POST | `/api/cases/{id}/assistant` | crew's case assistant: conversation + tablet vitals → Markdown answer + follow-ups (LLM; explains, never re-decides; nothing stored). Frontend and dev mock done, backend to do |
| DELETE | `/api/cases/{id}` | erasure |
| WS | `/ws/{role}/{id}` | events: `case.created`, `case.dispatched`, `case.updated`, `prealert.new` (ciphertext), `status.changed`, `case.deleted` |

Case state is kept **in memory** on the backend (hackathon scope). Only the ciphertext relay goes to the swappable store.

---

## 4. Frontend (React + Vite + TS + Tailwind v4)

Libraries: `react-router-dom`, `@tanstack/react-query`, `leaflet` + `react-leaflet`, `libsodium-wrappers`. Tailwind v4 via `@tailwindcss/vite`.
Shared: `api/client.ts` (typed fetch), `hooks/useSocket.ts`, `components/MapView.tsx`, `components/LkwClock.tsx` (the big "time since last-known-well" clock, which is the brand of the app), `components/ModelBadge.tsx`, `components/StrategyCompare.tsx`.

| Page | Key components | P0 behaviour |
|---|---|---|
| `/` | RolePicker | choose a role / hospital |
| `/dispatch` | CallInput (🎤 browser speech · ▶ scripted replay · text box), SttBadge, TranscriptView (final + grey interim text), ExtractionCard, AskNextList, MapView (incident pin + hospitals), StrategyCompare (preliminary), DispatchButton | live transcript → extraction updates every few seconds → ask-next list → create case + dispatch |
| `/ambulance/:unitId` | Driving: DriveView (map with road route and live GPS, ETA card), Update vitals dialog once the patient is aboard. On scene: PatientDetails (LkwClock panel, age, blood thinners, caller-reported signs), **RaceForm** (5 items → 0–9, LVO flag at ≥5), Vitals (tablet only), SendPreAlert. Over both: the case assistant (round button at the right end of the action bar → side panel; spoken or typed questions about the case and the protocol) | receives case via WS → drive → RACE entry → live re-decision → send pre-alert → transport |
| `/hospital/:hospitalId` | KeyLoader, AlertList (other hospitals' alerts shown as 🔒 ciphertext), AlertDetail (decrypted in browser), EtaCountdown, StatusButtons | only the target hospital can open the alert; status updates go back |
| `/region` | Heatmap (grid coloured by best strategy / minutes saved), RACE + LKW controls, click a point → StrategyCompare | the "any location" proof for the judges |

**RACE items (build the form from these):**
- Facial palsy 0–2
- Arm motor 0–2
- Leg motor 0–2
- Head/gaze deviation 0–1
- Aphasia (if right-sided weakness) **or** agnosia (if left-sided) 0–2

Total 0–9; **≥5 = suspected LVO**.

---

## 5. Repo layout

```
timeisbrain/
  backend/
    app/main.py  app/settings.py (pydantic-settings, reads .env)
    app/api/{cases,triage,routing,region,llm,stt}.py
    app/llm/{base,openai_compat,mock,factory}.py  app/llm/prompts/extract_v1.md
    app/stt/whisper_local.py        (P2, only for the whisper STT provider)
    app/triage/{schema,extractor,checklist}.py
    app/routing/{provider,matrix,osrm_public,haversine,engine,config}.py
    app/privacy/{keys,seal,relay,digest}.py
    app/realtime/hub.py
    data/hospitals.json  data/hospital_pubkeys.json  data/travel_matrix.json  data/sachsen-anhalt.geojson
    tests/  (engine, checklist, providers via MockProvider, seal round-trip)
    eval/run_eval.py  eval/transcripts/*.json
    pyproject.toml  .env.example
  frontend/  (Vite React TS)
    src/pages/{Home,Dispatch,Ambulance,Hospital,Region}.tsx
    src/components/…  src/api/client.ts  src/hooks/useSocket.ts  src/lib/crypto.ts
    src/stt/{types,browserSpeech,scriptedReplay,whisperUpload,index}.ts  src/hooks/useSpeech.ts
    src/stt/scripts/*.json          (synthetic German call transcripts for replay)
  scripts/
    precompute_matrix.py grid + public OSRM /table → backend/data/travel_matrix.json (run once)
    gen_keys.py          hospital keypairs
    geocode_hospitals.py Nominatim, 1 req/s, generic User-Agent
  docs/privacy-note.md  docs/pitch.md
  .gitattributes  .gitignore (.env, keys/)
```

---

## 6. Defaults so nothing blocks tonight (replace when the organisers' data arrives)

**Hospitals (draft from public sources, mark `"verified": false` until checked against the DSG directory):**

| Hospital | Role |
|---|---|
| Universitätsklinikum Magdeburg (UKMD) | supraregional → thrombectomy |
| Klinikum Magdeburg | supraregional SU (recertified 2025) → thrombectomy |
| BG Klinikum Bergmannstrost Halle | supraregional + comprehensive → thrombectomy |
| Krankenhaus Martha-Maria Halle-Dölau | supraregional comprehensive → thrombectomy |
| Universitätsklinikum Halle (Saale) | verify |
| Harzklinikum Dorothea Christiane Erxleben | certified SU (check which site) |
| AMEOS Klinikum Bernburg | SU (2016 cert, verify) |
| Stendal | SU was being set up in 2024 (verify) |
| Cross-border: Uelzen (Niedersachsen), Leipzig (Sachsen) | relevant at the state edges |

Sources: DSG stroke unit directory, Klinikum Magdeburg press release (July 2025), hospital websites, Science Media Center drive-time maps.

**Time constants (configurable):**
- Response to scene 12 min, on-scene 20 min
- Door-to-needle 30 min, door-to-groin (direct) 60 min
- Door-in-door-out (transfer) 90 min, transfer overhead 15 min
- Ambulance speed factor 1.0
- `MAX_NEEDLE_DELAY_MIN` 30
- Thrombolysis window 4.5 h from last-known-well; thrombectomy up to 24 h (beyond 6 h needs advanced imaging)

**Pitch scenario (strong, real gap):** an incident in **Salzwedel (Altmark)** with RACE 7. Public drive-time analyses put ~23,000 people there at ~49 min to the nearest stroke unit, in Uelzen across the border. Compare "nearest SU then transfer" against "direct to Magdeburg". Uelzen just needs to be in `hospitals.json`, because the public OSRM server already covers Niedersachsen. The fallback scenario stays inside Saxony-Anhalt, e.g. the Harz → regional SU vs Magdeburg.

---

## 7. Windows setup (once)

```powershell
winget install Git.Git OpenJS.NodeJS.LTS Ollama.Ollama astral-sh.uv
uv python install 3.12
cd backend; uv init --python 3.12; uv add fastapi "uvicorn[standard]" pydantic-settings openai httpx pynacl python-multipart supabase pytest
# later, only if you add the Whisper STT provider: uv add faster-whisper
cd ..\frontend; npm create vite@latest . -- --template react-ts; npm i react-router-dom @tanstack/react-query leaflet react-leaflet libsodium-wrappers; npm i -D tailwindcss @tailwindcss/vite @types/leaflet
ollama pull gemma3n:e4b          # can run in the background while you code against DeepSeek
```
**Routing data (once, after `hospitals.json` has coordinates):**
```powershell
cd backend; uv run python ..\scripts\precompute_matrix.py   # writes data\travel_matrix.json, commit it
```
Run: `uv run uvicorn app.main:app --reload` (backend :8000) and `npm run dev` (frontend :5173, Vite proxy `/api` + `/ws` → :8000).

---

## 8. Build order: vertical slices, each ends in something demoable

If time runs out, stop after any slice and you still have a working demo.

| # | Slice | Est. | Done when |
|---|---|---|---|
| S0 | Setup + skeletons, `.env.example`, Vite proxy, `/api/health` | 1 h | both servers run, health shows in UI |
| S1 | **Routing core:** `hospitals.json` (+ geocode script), `haversine` provider, `engine.py` + pytest, `/api/routing/decide`; Region page: click map → StrategyCompare | 3 h | clicking anywhere shows A vs B times + recommendation + why |
| S2 | `precompute_matrix.py` → `travel_matrix.json`, `matrix` provider (default), `osrm_public` route polylines on the map | 1.5 h | real road times from a local lookup; switch via `ROUTING_PROVIDER` |
| S3 | **Cases + WebSocket + 3 role screens** (plaintext first): Dispatch text input → create case → Ambulance gets it → RaceForm → re-decide → pre-alert → Hospital sees it → status back | 4 h | full chain across 3 browser tabs |
| S4 | **LLM plug-and-play:** base/openai_compat/mock/factory, extract prompt, checklist, ModelBadge; run on **DeepSeek**; then flip `.env` to **Ollama gemma3n:e4b** | 3 h | same Dispatch flow works on both providers with no code change |
| S5 | **Privacy:** gen_keys, sealed box in backend, decrypt in hospital browser, 🔒 for others, DELETE erasure, minimised payload; relay → Supabase (optional) | 2.5 h | the wrong hospital can't read the alert; delete removes it |
| S6 | **Region heatmap:** run the engine over every grid point in `travel_matrix.json` → GeoJSON (cached per RACE) → Region page layer + RACE toggle | 1.5 h | map coloured by best strategy / minutes saved |
| S7 | **Voice (browser):** `SttProvider` interface + `browserSpeech` (de-DE, interim, auto-restart) + `scriptedReplay` + `useSpeech` hook + SttBadge | 1 h | speaking German into the mic fills the transcript live; replay works with the mic off |
| S8 | `eval/run_eval.py` + 20–30 synthetic transcripts → DeepSeek vs Gemma 3n table | 1.5 h | a numbers slide for the pitch |
| S9 | Pitch + privacy note: Salzwedel scenario numbers, architecture slide, privacy choices | 2 h | rehearsed 3-screen demo |
| S10 *(stretch)* | Hedera digests · finer grid (1–2 km) · fine-tuned model via `LLM_MODEL` · local Whisper STT provider | — | — |

Critical path: S0 → S1 → S3 → S4 → S7 → S5 → S9. S7 is cheap and high-impact, so do it right after S4. S2 and S6 can be done by a teammate in parallel.

---

## 9. Verification
- `uv run pytest`: engine (hand-computed A/B cases, edge cases RACE<5, outside 4.5 h, anticoagulated), checklist ordering, seal/unseal round-trip (PyNaCl ↔ a libsodium test vector), provider contract test using `MockProvider`.
- Provider swap: run `eval/run_eval.py --provider deepseek` then `--provider ollama`. Both produce valid `TriageExtraction` JSON; `/api/llm/health` and the UI badge show the active model.
- Routing:
  - `curl.exe "https://router.project-osrm.org/route/v1/driving/11.63,52.13;11.97,51.48?overview=false"` (Magdeburg → Halle) returns a plausible duration (~1 h).
  - The `matrix` provider gives a value within ~10% of that for the same point.
  - With Wi-Fi off, `/api/routing/decide` still works (only the polylines fall back to straight lines).
- STT: in Chrome/Edge on `localhost`, 🎤 → speak a German sentence → interim text turns final; recognition keeps running after 60 s of silence (auto-restart); ▶ scripted replay fills the transcript with the mic off; the badge shows local/cloud.
- End-to-end (3 tabs): speak or replay the call → fields + ask-next appear → dispatch → ambulance enters RACE 7 → recommendation flips to the thrombectomy center with an explanation → pre-alert → the target hospital decrypts, another hospital sees 🔒 → DELETE → the alert is gone everywhere.
- Region page renders the heatmap; clicking the Salzwedel area shows minutes saved vs "nearest hospital".
