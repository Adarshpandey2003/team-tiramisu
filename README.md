# Time Is Brain

Team Tiramisu built this prototype at the MedTech & More Hackathon Magdeburg (3–5 Dec 2026). It is a prehospital stroke routing decision aid for Saxony-Anhalt. For any incident location and stroke severity, it compares two routes. **Drip-and-ship** goes to the nearest stroke unit for thrombolysis, then transfers the patient for thrombectomy. **Mothership** drives straight to a thrombectomy center. The tool recommends the faster route for the patient and explains why in plain words. The call taker's speech is turned into structured fields by an LLM. The RACE score, the "ask next" checklist and the routing decision are deterministic Python. The receiving hospital gets an end-to-end encrypted, minimised pre-alert that only it can read and that can be erased. **Synthetic data only.**

## What's in this repo

| Folder | What | Stack |
|---|---|---|
| [`backend/`](backend) | API, triage, routing engine, privacy relay, local Whisper speech-to-text, LLM providers | Python 3.12, FastAPI |
| [`frontend/`](frontend) | Web app for Dispatch, Ambulance, Hospital and Region | React 19, Vite, Tailwind, TypeScript |
| [`mobile/`](mobile) | **Tiramisu Crew**: the Android app for the ambulance crew, with the case assistant running MedGemma 4B **on the phone** | React Native, Expo SDK 58 (development build), llama.rn |
| [`scripts/`](scripts) | Dev launcher, hospital key generator, matrix precompute | Python, Node |
| [`docs/`](docs) · [`design/`](design) | API contract, privacy note, pitch, Stitch designs | |

### Android app (download)

- **APK (v1.0.0, arm64-v8a):** [download the APK](https://expo.dev/artifacts/eas/i_mVeZA2rKzCRvgqszOndTPlkZGi2RWnlf0Gq0NSpUE.apk). Open the link on the phone, install it and allow "install unknown apps" once. Phones are arm64 only.
- **Expo build page:** [expo.dev › tiramisu-crew › build 1a806c0e](https://expo.dev/accounts/avinash12291/projects/tiramisu-crew/builds/1a806c0e-50fa-4e9f-acae-4bd7a18ea8a4) (EAS `development` profile, built 4 Dec 2026)
- **Expo project:** [expo.dev/@avinash12291/tiramisu-crew](https://expo.dev/accounts/avinash12291/projects/tiramisu-crew)

This is an Expo **development build**, not an Expo Go app, because llama.rn, MapLibre and speech recognition are native modules. After installing, start Metro on the laptop (`cd mobile; npm install; npm start`) and open the app. The phone reaches the laptop backend over Wi-Fi, so start the backend with `--host 0.0.0.0` (see [mobile/README.md](mobile/README.md)). The on-device model, [MedGemma 4B Q4_K_M GGUF](https://huggingface.co/unsloth/medgemma-4b-it-GGUF) (~2.5 GB), is downloaded inside the app or copied with `adb push`.

## The four roles

| Screen | URL | Who | What it does |
|---|---|---|---|
| **Dispatch** | `/dispatch` | Call taker at the dispatch center | Turns a live or replayed English-language call into a transcript. The LLM extracts the stroke signs, last-known-well, anticoagulants, age and address. A deterministic "ask next" list follows. The screen shows a preliminary routing and lets the call taker create the case and dispatch a unit. |
| **Ambulance** | `/ambulance/:unitId` | Paramedics (e.g. `RTW-SAW-1`) | Receives its own cases live, with the big last-known-well clock. The crew enters the RACE items (0–9, ≥ 5 = suspected LVO). The screen re-decides drip-and-ship vs mothership with a "why", shows the route map and sends the sealed pre-alert. |
| **Hospital** | `/hospital/:hospitalId` | Receiving stroke unit (e.g. `KMD`) | Loads its secret key file. The pre-alert is decrypted **in the browser**, with an ETA countdown and a preparation checklist. The screen reports arrival, needle and groin back. Alerts for other hospitals show as 🔒 ciphertext. |
| **Region** | `/region` | Judges, planners | A heatmap of the whole state by recommended strategy and minutes saved. RACE and LKW controls, scenario buttons (the 8 handout SHOW cases), and click anywhere for the full comparison. |

`/` is a role picker.

## Architecture

```
 Browser (React 19 + Vite + Tailwind, TS)                    FastAPI backend (Python 3.12)
┌──────────────────────────────────────┐   REST + WS    ┌─────────────────────────────────────────────┐
│ /dispatch   STT in the browser:       │  /api  /ws     │ api/        routers (cases, triage, routing, │
│             Web Speech en-US          │◀─────────────▶ │             region, prealerts, llm, ws)      │
│             | scripted replay | text  │  (Vite proxy   │ triage/     schema, LLM extractor, LKW       │
│             (only TEXT leaves)        │   :5173→:8000) │             parser, ask-next checklist       │
│ /ambulance  RACE form, route map      │                │ llm/        plug-and-play providers ─────────┼─▶ DeepSeek (dev only)
│ /hospital   libsodium: open sealed    │                │             (OpenAI-compatible) + mock       │─▶ Ollama medgemma2:e4b (local)
│             pre-alert with the key    │                │ routing/    deterministic engine + provider ─┼─▶ travel_matrix.json (default)
│             file (sessionStorage)     │                │             (matrix | osrm_public | haversine)│─▶ public OSRM (map lines only)
│ /region     heatmap + scenarios       │                │ privacy/    sealed box (X25519), relay with  │
└──────────────────────────────────────┘                │             TTL, salted digests, erasure     │
                                                         │ realtime/   WebSocket hub, per-role fan-out  │
                                                         │ cases/      in-memory case store             │
                                                         └─────────────────────────────────────────────┘
 backend/data: hospitals.json (14 handout centers) · hospitals_extension.json (cross-border, off) · hospital_pubkeys.json · travel_matrix.json · time_profiles.yaml · units.json · handouts/ (official challenge data)
 backend/keys/<ID>.key: hospital secret keys (git-ignored; the server never reads them)
```

Golden rule: the LLM only **extracts** fields and phrases the next question. The RACE score, the checklist and the routing decision are deterministic and unit-tested, and every decision carries a human-readable explanation.

## Setup (Windows, PowerShell)

Prerequisites: Python 3.12, Node.js 22 LTS (Vite 8 needs 20.19+ or 22.12+), Git, [Ollama](https://ollama.com/download) for the local LLM. An NVIDIA GPU is recommended for Whisper and Ollama, but both also run on CPU.

### The two local models

| Used for | Model | Link | Size | How it gets installed |
|---|---|---|---|---|
| Speech-to-text (Dispatch, `whisper` mode) | Whisper `large-v3-turbo` (faster-whisper / CTranslate2) | [huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo) | ~1.6 GB | Downloaded automatically on the first backend start |
| Extraction of call facts + case assistant (LLM) | MedGemma 2 E4B via Ollama | [ollama.com/library/medgemma2](https://ollama.com/library/medgemma2) | ~6.6 GB | `ollama pull medgemma2:e4b` |

The phone app uses its own on-device model, [MedGemma 4B GGUF](https://huggingface.co/unsloth/medgemma-4b-it-GGUF) (see [mobile/README.md](mobile/README.md)).

```powershell
git clone https://github.com/Adarshpandey2003/team-tiramisu.git; cd team-tiramisu

# LLM: Ollama + MedGemma (Ollama runs in the background on http://localhost:11434)
ollama pull medgemma2:e4b
ollama run medgemma2:e4b "Say OK"               # optional smoke test

# backend (requirements.txt includes faster-whisper for local speech-to-text)
py -3.12 -m venv backend\.venv
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt
copy backend\.env.example backend\.env          # defaults: Ollama medgemma2:e4b + Whisper large-v3-turbo, no key needed
# (requirements.txt includes faster-whisper + the CUDA 12 cuBLAS/cuDNN 9 wheels for local speech-to-text, ~1.5 GB;
#  the Whisper model itself, ~1.6 GB, downloads on the first backend start; see "Speech-to-text" below)

# frontend
cd frontend; npm install; cd ..

# hospital keypairs (public keys -> backend/data/hospital_pubkeys.json, secret keys -> backend/keys/)
backend\.venv\Scripts\python scripts\gen_keys.py

# run both (backend :8000, frontend :5173), Ctrl+C stops both
python scripts\dev.py
```

Open http://localhost:5173. The browser only talks to Vite, which proxies `/api` and `/ws` to the backend.

`scripts/dev.py` options:

| Flag | Effect |
|---|---|
| `--mock` | Starts the backend with `LLM_PROVIDER=mock` (offline keyword extractor, no API key needed). |
| `--backend-port 8010` | Runs uvicorn on another port and points the Vite proxy there (`TIB_BACKEND`). |
| `--frontend-port 5180` | Runs Vite on another port (`--strictPort`, so it fails rather than moving). |
| `--no-reload` | Starts uvicorn without `--reload`. |
| `--bypass-lock` | Lets Vite start even though another Vite dev server for this project is already running (Vite 8 refuses by default). Use it for a second copy on other ports. |

If `backend/.venv` or `frontend/node_modules` is missing, the launcher prints the setup commands above and exits.

To start the two servers by hand:

```powershell
cd backend;  .venv\Scripts\python -m uvicorn app.main:app --reload --reload-dir app --port 8000
cd frontend; npm run dev                                   # http://localhost:5173
```

`gen_keys.py` keeps existing keys. Pass `--force` to regenerate them all, which makes old alerts unreadable.

## Configuration

All backend settings live in `backend/.env` (template: `backend/.env.example`). Restart the backend after changing it.

### LLM provider (plug-and-play)

All providers speak the OpenAI-compatible Chat Completions API. Switching is config only.

| Provider | `.env` | Notes |
|---|---|---|
| `deepseek` | `LLM_PROVIDER=deepseek`, `LLM_BASE_URL=https://api.deepseek.com`, `LLM_MODEL=deepseek-v4-pro`, `LLM_API_KEY=sk-...`, `LLM_JSON_MODE=json_object` | Cloud API outside the EU: **development with synthetic transcripts only**. The UI badge says "cloud · dev only". |
| `ollama` (**default in `.env.example`**) | `LLM_PROVIDER=ollama`, `LLM_BASE_URL=http://localhost:11434/v1`, `LLM_MODEL=medgemma2:e4b`, `LLM_API_KEY=ollama`, `LLM_JSON_MODE=json_object`, `LLM_IS_LOCAL=true` | Local model ([medgemma2](https://ollama.com/library/medgemma2)). Install it first with `ollama pull medgemma2:e4b`. This is the production/privacy setup. Lighter option: [`gemma3n:e4b`](https://ollama.com/library/gemma3n) with `LLM_JSON_MODE=json_schema`. |
| `vllm` | `LLM_PROVIDER=vllm` plus base URL and model | For a fine-tuned model served elsewhere (later). |
| `mock` | `LLM_PROVIDER=mock` (or `python scripts\dev.py --mock`) | Offline keyword extractor. Also the automatic fallback when the configured provider is not usable. |

To switch at runtime without a restart (live A/B), call the backend directly. Ollama then uses the defaults above.

```powershell
Invoke-RestMethod -Method Post http://localhost:8000/api/llm/provider -ContentType application/json -Body '{"provider":"ollama"}'
```

`GET /api/llm/health` shows the active provider, model, local/cloud and latency (the badge in the top bar).

### Routing provider

`ROUTING_PROVIDER` in `backend/.env`:

- `matrix` (default): looks up `backend/data/travel_matrix.json`, which was precomputed once from the public OSRM server. It covers 2,295 grid points at 3 km spacing × 24 hospitals (14 handout + 10 extension), plus hospital × hospital transfers. Offline and instant, so incident coordinates never leave the system.
- `osrm_public`: live times from `OSRM_PUBLIC_URL`. It needs internet, so use synthetic points only.
- `haversine`: distance × 1.3 ÷ 70 km/h. It runs fully offline (tests). It underestimates mountain roads such as the Harz.

Route polylines on the maps always come from public OSRM. If you are offline, the maps fall back to straight lines.

Clinical and logistic times come from the handout (`time-targets.json`) as two profiles in `backend/data/time_profiles.yaml`: `target` and `realistic` (default, `TIME_PROFILE`). Restart the backend after editing. Each decision records `constants_version` (`<profile>:<hash of that file>`). `DECISION_MODE` = `rule` (default, RACE ≥ 5) or `expected` (expected time to effective treatment from p_lvo). `INCLUDE_EXTENSION_HOSPITALS=true` adds the cross-border hospitals. To rebuild the matrix after changing the hospital files (about 32 requests to the public server, throttled), run:

```powershell
backend\.venv\Scripts\python scripts\precompute_matrix.py
```

### Speech-to-text (local Whisper)

The `whisper` input mode on Dispatch sends short audio chunks to `POST /api/stt/transcribe`. The backend runs
[faster-whisper](https://github.com/SYSTRAN/faster-whisper) with Whisper `large-v3-turbo` **on this PC**, so no audio leaves the machine.
Audio is processed in memory and never stored; transcripts are never logged.

- **GPU (recommended):** any NVIDIA GPU with ≥ 3 GB free VRAM and a CUDA 12 driver (≥ 525). No CUDA toolkit install is needed: the
  `nvidia-cublas-cu12` and `nvidia-cudnn-cu12==9.*` pip wheels (in `requirements.txt`, marked optional) bring the DLLs, and the backend
  registers `site-packages/nvidia/*/bin` itself on Windows. Without a GPU, skip those two packages; it runs on CPU (slower, see below).
- **First run:** the backend starts loading the model in the background at startup. The first time, it downloads ~1.6 GB from
  Hugging Face (`mobiuslabsgmbh/faster-whisper-large-v3-turbo`) into `%USERPROFILE%\.cache\huggingface`. Until it's loaded,
  `GET /api/stt/health` shows `loaded: false` and transcribe requests wait. If CUDA fails it falls back to CPU and `error` says why.
- Check: `Invoke-RestMethod http://localhost:8000/api/stt/health` → `{available, loaded, model, device, compute_type, language, error}`.

| `.env` | Default | Meaning |
|---|---|---|
| `STT_ENABLED` | `true` | `false` = endpoint answers 503, nothing is loaded. |
| `STT_LANGUAGE` | `en` | Default language: `en`, `de` or `auto` (the frontend can send `language` per request). |
| `WHISPER_MODEL` | `large-v3-turbo` | Any faster-whisper model name, or a local CTranslate2 model directory (offline install). |
| `WHISPER_DEVICE` | `auto` | `auto` (CUDA if a GPU is visible), `cuda`, `cpu`. |
| `WHISPER_COMPUTE_TYPE` | `auto` | `auto` = `int8_float16` on CUDA, `int8` on CPU. |
| `WHISPER_BEAM_SIZE` | `1` | Greedy decoding (fastest); 5 = slightly better, slower. |
| `WHISPER_PRELOAD` | `true` | Load + warm the model at startup (otherwise on the first request). |

### Frontend

- `TIB_BACKEND`: the backend URL for the Vite proxy (default `http://localhost:8000`).
- `VITE_STT_PROVIDER` = `browser` | `replay` | `text` | `whisper`: the initial input mode on Dispatch. The default is browser speech when it is supported, otherwise replay.
- `VITE_MAP_TILE_URL` / `VITE_MAP_TILE_ATTRIBUTION`: an alternative tile server.

## Hospital keys

- `scripts/gen_keys.py` creates one X25519 keypair per hospital in `backend/data/hospitals.json`.
- Each **public** key goes to `backend/data/hospital_pubkeys.json` (committed, served at `/api/prealerts/pubkeys`).
- Each **secret** key goes to `backend/keys/<ID>.key`, for example `backend/keys/LG.key`. It is one line of base64, and the files are git-ignored. **The server never reads these files.**
- On `/hospital/<ID>`, use the key panel: pick or drag the `<ID>.key` file, or paste its content. The page derives the public key and checks it against the published one, then keeps the secret key in `sessionStorage` for this tab only (gone when the tab closes). Decryption happens in the browser with libsodium (`crypto_box_seal_open`).
- In a real deployment each hospital generates and holds its own key, ideally on a smartcard or HSM. Here they sit in one folder only for the demo.

## Tests

```powershell
cd backend;  .venv\Scripts\python -m pytest -q                 # engine, checklist, LKW parser, privacy, cases, WebSocket
cd frontend; npm test                                           # vitest: format, geo, crypto, STT providers, cache helpers
cd frontend; npx tsc -p tsconfig.app.json --noEmit; npx oxlint src
cd backend;  .venv\Scripts\python eval\run_eval.py --provider mock   # triage eval (24 synthetic calls), see backend/eval/README.md
node scripts\js_seal_check.mjs                                  # Python sealed box <-> libsodium.js interop
```

`RUN_LIVE=1 .venv\Scripts\python -m pytest -q tests\test_llm_live.py` runs the live smoke test against the configured LLM. It is skipped by default.

## Demo walkthrough (three tabs, plus Region)

Run `python scripts\dev.py` and open three browser tabs (Chrome or Edge, for speech).

1. **Dispatch** (`/dispatch`): choose **scripted replay** and the Salzwedel call (`salzwedel-lvo`), then press play. The synthetic English call streams in word by word. Extracted fields fill in live (face, arm, speech, last-known-well, anticoagulants, age, address), and the "ask next" list shrinks. The incident pin appears with a preliminary recommendation. Create the case and dispatch **RTW-SAW-1**, the nearest unit. With a microphone you can speak English instead (browser speech; the badge shows local or cloud).
2. **Ambulance** (`/ambulance/RTW-SAW-1`): the case arrives over the WebSocket with the address, callback number and the running last-known-well clock. Enter the RACE items, e.g. total **7**. The recommendation and its reasons update (handout hospitals, realistic profile, ground only: Gardelegen in rule mode because going direct to Klinikum Magdeburg would delay thrombolysis by 39 min; see docs/scenario-numbers.md for helicopter / expected-mode numbers). Send the pre-alert. It is sealed for the target hospital only.
3. **Hospital** (`/hospital/<target id>`, e.g. `GA` or `KMD`): load `backend/keys/<id>.key`. The alert decrypts in the browser: RACE, LVO flag, LKW, anticoagulants, ETA countdown (no age: privacy by design) and preparation checklist. It contains no name, address or phone number. Press **arrived**, then **groin**; the ambulance and dispatch tabs update. Now open another hospital (e.g. `/hospital/WOB`) in a second tab. It sees that an alert exists (🔒) but cannot read it.
4. **Erasure**: delete the case from Dispatch. The case, the relay ciphertext and the digest salts disappear on every screen.
5. **Region** (`/region`, for the judges): the heatmap of the state at RACE 7 / LKW 60 min. Blue cells favour going direct. Click a handout scenario (SHOW-01 Salzwedel, SHOW-02 Harz at night, …), or anywhere on the map, for the full comparison. Change RACE to 3 and most of the map turns back to "nearest stroke unit".

The pitch numbers are in [docs/scenario-numbers.md](docs/scenario-numbers.md) and the script in [docs/pitch.md](docs/pitch.md).

## Data caveats

- **Synthetic data only.** All calls, patients, addresses, phone numbers and ambulance units are invented. Never enter real patient data.
- **Hospitals = the official handout** (`backend/data/handouts/centers.csv`, 14 centers, six thrombectomy hubs incl. Dessau; capabilities simplified for the hackathon, DSG list non-commercial use, OSM ODbL). The cross-border hospitals in `hospitals_extension.json` are our own unverified research (`verified=false`) and are off by default.
- Drive times are OSRM car times × 0.85 for blue-light driving (`ambulance_speed_factor` in `time_profiles.yaml`, handout: 10–20 % faster). Helicopter legs use the handout model (10 + km/220 km/h + 5 min). The matrix is slightly pessimistic in absolute terms (+3–21 % vs live OSRM). Minutes *saved* are much more accurate, because both strategies carry the same bias.
- Time profiles (DTN, DIDO, …) are the primer's targets / realistic values, not measured regional values. The 30 min needle-delay cap (rule mode) and the 10 min helicopter gain threshold are team choices.
- This is a decision aid prototype, not a medical device. Case state lives in memory and there is no authentication. See the production hardening list in the privacy note.

## Docs

- [PLAN.md](PLAN.md): build plan and design decisions
- [mobile/README.md](mobile/README.md): the Android crew app (Expo dev build, on-device MedGemma, EAS build, LAN setup)
- [docs/api-contract.md](docs/api-contract.md): REST + WebSocket contract
- [docs/frontend-kit.md](docs/frontend-kit.md): shared React components, hooks and the API client
- [docs/privacy-note.md](docs/privacy-note.md): GDPR privacy note (data flows, encryption, erasure, ledger digests)
- [docs/scenario-numbers.md](docs/scenario-numbers.md): pitch scenario numbers (Salzwedel, Harz) and matrix accuracy
- [docs/pitch.md](docs/pitch.md): 3-minute pitch script and slide outline
- [backend/eval/README.md](backend/eval/README.md): triage extraction eval (DeepSeek vs mock; Gemma 3n plan)
- `design/stitch/`: the Stitch design reference for each page (HTML + PNG)
