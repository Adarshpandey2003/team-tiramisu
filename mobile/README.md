# Tiramisu Crew — the ambulance app of *Time is Brain*

React Native (Expo SDK 58, TypeScript, expo-router) app for the paramedic crew. It mirrors the web crew page of
[`frontend/`](../frontend) (`src/pages/Ambulance.tsx`) on an Android phone or tablet, and
adds the key feature: the **case assistant runs MedGemma 4B on the phone** (llama.cpp via
[`llama.rn`](https://github.com/mybigday/llama.rn)). The routing decision, RACE scoring and every clinical fact stay
deterministic and come from the backend; the model only phrases them and never decides.

```
 ┌───────────────────────────── Android phone (Tiramisu Crew) ─────────────────────────────┐
 │  Sign-in (backend URL, unit) → Crew page: case header + LKW clock, patient, vitals,      │
 │  RACE + gauge, route (StrategyCompare), routing options, sealed pre-alert, status,       │
 │  map (Leaflet in a WebView)                                                              │
 │                                                                                          │
 │  Case assistant ──► MedGemma 4B Q4_K_M (GGUF, llama.rn, on-device, ~3 GB RAM)            │
 │        │  prompt + minimised facts from the backend; chat never stored or logged         │
 │        └─ fallback: backend POST /assistant (laptop LLM or fixed rules)                  │
 └───────────────┬──────────────────────────────────────────────────────────────────────────┘
                 │  Wi-Fi (same network)  http://<laptop-LAN-IP>:8000  +  ws://…/ws/ambulance/{unit}
 ┌───────────────▼──────────────── Laptop: team-tiramisu backend (FastAPI) ────────────────┐
 │  /api/cases?unit_id=…  /race  PATCH  /prealert  /status  /api/hospitals(/units)          │
 │  /api/routing/geometry   POST /api/cases/{id}/assistant/context  (prompt + facts, new)   │
 │  POST /api/cases/{id}/assistant  (fallback answer)                                       │
 └──────────────────────────────────────────────────────────────────────────────────────────┘
```

## What is where

| Path | What |
| --- | --- |
| `src/app/` | Screens (expo-router): `settings` (sign-in), `crew` (the crew page), `model` (model manager) |
| `src/shared/` | **Verbatim copies** of the web's non-DOM code (see below). Do not edit; run `npm run sync-shared` |
| `src/components/` | **RN rebuilds** of the web components, same names, props, structure and copy |
| `src/llm/` | MedGemma catalog, GGUF download / adb-push detection, llama.rn provider, prompt + JSON parsing |
| `src/assistant/` | `useCrewAssistant` (on-device first, backend fallback), `useDictation` (voice) |
| `src/api/assistantContext.ts` | Client for the new `assistant/context` endpoint |
| `src/config/backend.ts` | Configurable backend URL (the copies' relative `/api` and `ws` URLs are routed through it) |
| `src/native/optional.ts` | Lazy, guarded loading of llama.rn / speech recognition / MapLibre, so the app also runs in Expo Go |
| `src/nav/`, `src/components/nav/` | "Start driving": navigation engine (GPS / simulated drive, progress, reroute, voice), its screen and two maps |
| `src/alarm/` | New-case alarm: detection, the full-screen alert, the sound + vibration player |
| `scripts/build-alarm-sound.mjs` | Synthesises the (original) alarm tone into `assets/sounds/stroke-alarm.wav` + an inlined data URI |
| `src/theme/tokens.ts`, `src/ui/` | The web's tib palette (light/dark), Figtree + JetBrains Mono, Astryx-like primitives |
| `scripts/sync-shared.mjs` | Re-copies the shared files from `../frontend/src` (`--check` to verify) |
| `scripts/build-leaflet.mjs` | Inlines Leaflet into `src/components/map/leafletAssets.generated.ts` (no CDN) |

### Reused verbatim (`src/shared/`, synced by `scripts/sync-shared.mjs`)

`api/types.ts`, `api/client.ts`, `lib/format.ts`, `lib/geo.ts`, `hooks/useSocket.ts`, `hooks/useNow.ts`,
`hooks/useHospitals.ts`, `components/ambulance/{caseCache,useUnitCases,useRace,useAssistant}.ts`.
Each starts with a "GENERATED COPY — edit in team-tiramisu/frontend" header. Two declared patches (the script fails
loudly if they stop matching): `client.ts` fetches through `backendFetch()` (configured URL + 15 s timeout, 60 s for
the assistant) and `useSocket.ts` takes protocol/host from
`backendLocation()` instead of `window.location`. `src/shared/components/ambulance/InlineError.tsx` is the one
hand-written RN file in there (the copies import it; same `errorText()`).

### Rebuilt in React Native (same names / props / copy)

`LkwClock`, `RaceGauge` (react-native-svg), `StrategyCompare` (🚑/🚁 per leg, p_lvo, flags, "Why"),
`RoutingOptionsControl` (helpers verbatim), `ModelBadge`, and `ambulance/`: `PatientDetails`, `LkwOverride`, `Vitals`,
`RaceForm`, `StatusBar`, `SendPreAlert`, `CaseRoutingOptions`, `Assistant` (`AssistantButton`, `AssistantPanel`),
`DriveView` (Leaflet map in a WebView: incident, base, target hospital, road from `/api/routing/geometry`).
Differences: the overview map has no live GPS (the live position is in "Start driving" only), the vitals and assistant
open as full-screen sheets. App-only additions: **Start driving** (turn-by-turn navigation) and the **new-case alarm**,
below.

## Setup

Prerequisites: Node 24, npm, a phone with Android 10+ (tested target: Galaxy S25 Ultra, 12 GB RAM, Snapdragon 8 Elite).

```bash
npm install
```

> **Windows + Git Bash:** `llama.rn`'s postinstall downloads its prebuilt native libs and unpacks them with `tar`. Git
> Bash's GNU tar fails on `C:\…` paths ("gzip: stdin: unexpected end of file"). Run `npm install` from PowerShell/cmd
> (Windows' own `tar.exe`), or: `npm install --ignore-scripts` then
> `PATH="/c/Windows/System32:$PATH" node node_modules/llama.rn/install/download-native-artifacts.js`.
> EAS builds (Linux) are not affected.

Backend address: set it in the app (Sign in → Backend address), or as the default at build time:
`cp .env.example .env.local` and set `EXPO_PUBLIC_API_URL=http://<laptop-LAN-IP>:8000`.

### The backend on the laptop (team-tiramisu)

The phone reaches the laptop over Wi-Fi, so uvicorn must listen on all interfaces:

```powershell
cd team-tiramisu\backend
.venv\Scripts\python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
# laptop IP: ipconfig → IPv4 address of the Wi-Fi adapter
# allow port 8000 through the Windows firewall (admin PowerShell, once):
New-NetFirewallRule -DisplayName "Time is Brain backend 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private
```

Make the Wi-Fi a *Private* network in Windows (or add `Public` to `-Profile`). Test from the phone's browser:
`http://<laptop-IP>:8000/api/health`. In the app: Sign in → "Test the connection" → choose the unit (e.g. `RTW-MD-1`).

## Run

Metro runs on **port 8082** in all scripts (8081 is taken by the Oracle TNS listener on the dev laptop).

### Develop in Expo Go (no build needed)

```bash
npm run go          # = npx expo start --go --port 8082   (phone and laptop in the same Wi-Fi)
npm run go:tunnel   # = npx expo start --go --tunnel --port 8082   (other networks)
```

Scan the QR code with **Expo Go** (Play Store; it must support SDK 58). Everything works except the native modules:
the assistant shows "On-device model needs the dev build" and answers from the backend
(`POST /api/cases/{id}/assistant`), questions are typed (no voice), and the navigation map is the 2D Leaflet one
instead of MapLibre 3D. The maps use `react-native-webview`; GPS, voice prompts and keep-awake (`expo-location`,
`expo-speech`, `expo-keep-awake`) all work in Expo Go.

### Development build (MedGemma on the phone, voice)

```bash
npm run dev         # = npx expo start --dev-client --port 8082
```

Open the installed *Tiramisu Crew* dev build and pick the Metro server (same Wi-Fi). Build it once with either route:

**A. EAS (cloud, no Android SDK needed)**

```bash
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile development   # APK, developmentClient: true (eas.json)
```

Install the APK from the link / QR code. Only arm64-v8a is built (`expo-build-properties` → `buildArchs`).

**B. Local Gradle**

Prerequisites: JDK 17, Android SDK (Android Studio) with the platform, NDK and CMake versions the generated
`android/build.gradle` asks for (SDK Manager; Gradle installs missing ones when licences are accepted),
`ANDROID_HOME` set (e.g. `%LOCALAPPDATA%\Android\Sdk`) and `platform-tools` on `PATH`; phone with USB debugging.

```bash
npm run android     # = npx expo run:android --port 8082  (runs prebuild, builds the debug APK, installs it)
```

`android/` is generated (Continuous Native Generation) and git-ignored; configure native things in
`app.config.ts`, never by hand. `npm run prebuild` regenerates it.

## The model: MedGemma 4B on the phone

Chosen GGUF (checked 2026-12-04 with `https://huggingface.co/api/models?search=medgemma-4b&filter=gguf`; downloads
without a token, HTTP 200):

| | Repo | File | Size | SHA-256 |
| --- | --- | --- | --- | --- |
| Default | `unsloth/medgemma-4b-it-GGUF` | `medgemma-4b-it-Q4_K_M.gguf` | 2,489,894,720 B (2.49 GB) | `d842e8d2…afe751f3` |
| Higher quality | `unsloth/medgemma-4b-it-GGUF` | `medgemma-4b-it-Q8_0.gguf` | 4,130,402,880 B (4.13 GB) | `d49d917b…bd77cf` |

Alternatives: `bartowski/google_medgemma-4b-it-GGUF` (same sizes), and the newer `unsloth/medgemma-1.5-4b-it-GGUF`.
Google's own `google/medgemma-4b-it` is gated. **License:** MedGemma is under Google's
[Health AI Developer Foundations terms](https://developers.google.com/health-ai-developer-foundations/terms) (the
GGUF repos inherit them; `license: other`). Read them before use; it is not a medical device and the app never lets
it decide. Only the text model is used (no `mmproj` vision projector). An optional Hugging Face token (secure storage)
is supported for gated repos.

### Getting it onto the phone

1. **In the app, on Wi-Fi:** Settings → Manage the on-device model → Download. Resumable (pause / resume, survives an
   app restart), the screen stays on, the size is checked before the file is used. Stored in the app's documents:
   `/data/user/0/com.tiramisu.crew/files/models/`.
2. **adb push** (download once on the laptop, e.g. `huggingface-cli download unsloth/medgemma-4b-it-GGUF medgemma-4b-it-Q4_K_M.gguf`):
   ```bash
   adb push medgemma-4b-it-Q4_K_M.gguf /sdcard/Android/data/com.tiramisu.crew/files/models/
   ```
   If the app does not list it ("Look for the model again"), copy it into the app's own folder (debug/dev builds):
   ```bash
   adb push medgemma-4b-it-Q4_K_M.gguf /data/local/tmp/
   adb shell run-as com.tiramisu.crew mkdir -p files/models
   adb shell run-as com.tiramisu.crew cp /data/local/tmp/medgemma-4b-it-Q4_K_M.gguf files/models/
   adb shell rm /data/local/tmp/medgemma-4b-it-Q4_K_M.gguf
   ```

Then **Load into memory**. Defaults (model manager → Performance): context 4096 tokens, 6 CPU threads, CPU only
(`n_gpu_layers: 0`, llama.cpp's ARM NEON/i8mm path). "Try the GPU" sets `n_gpu_layers: 99` for the Adreno OpenCL
backend (experimental in llama.rn; the manifest declares `libOpenCL.so` as optional). **Unload** releases the context
(the app also unloads when it goes to the background, so Android does not kill it).

**Memory:** Q4_K_M needs about 3–3.5 GB of free RAM with a 4k context (weights mmapped + KV cache); Q8_0 about
5 GB. 8 GB phones should use Q4_K_M; 6 GB phones may fail to load (the backend then answers).

**Expected speed (estimate, not measured):** on a Snapdragon 8 Elite, CPU, Q4_K_M: prompt processing roughly
50–150 tokens/s and generation roughly 8–15 tokens/s. The prompt (system + facts) is about 1.5–2.5k tokens, so the
**first answer may take ~20–45 s**; follow-ups are faster because llama.cpp reuses the cached prompt prefix (the phone
puts the time-dependent facts last for that reason). Answers are ≤ ~120 words. Q8_0 is slower; the GPU option may or
may not help. Measure on the device before the demo.

### How the on-device assistant works

1. `POST /api/cases/{id}/assistant/context` with the phone's vitals (in the body, never in the URL) returns the
   backend's `assistant_v1` system prompt, user template and the **same minimised deterministic facts**
   `app/assistant/facts.py` builds for the backend LLM (no address, callback number, coordinates, exact age, unit).
2. The phone fills the template (compact facts JSON, last 10 turns ≤ 1000 chars each) and runs MedGemma with the GGUF's
   Gemma 3 chat template (jinja; hand-written Gemma format as fallback), JSON-schema-constrained sampling
   (`{reply, suggestions}`), temperature 0.2, ≤ 450 tokens, 90 s timeout.
3. The reply is parsed like the backend does (fences/prose tolerated, reply capped at 1000 chars, ≤ 3 new
   suggestions, else the seed questions). Invalid twice, error or timeout → `POST /api/cases/{id}/assistant`.
4. The badge shows who answered: **🟢 MedGemma on this phone**, the backend LLM (local server / cloud API), or the
   backend's fixed rules. If the backend is unreachable, the facts fetched last in this session are reused and the
   answer says so.
5. The chat lives in memory only (per case): never stored, never logged. Voice: `expo-speech-recognition` with
   on-device recognition when the phone supports it; nothing is recorded.

## Start driving (turn-by-turn navigation)

A Google-Maps-like driving view for the crew. Open it with **Start driving** on the map (bottom right), **Drive** in the
header, or straight from a new-case alert.

- **Destination:** before the crew is on scene (status new / dispatched) the patient, with a *Patient | Hospital*
  switch; afterwards the hospital = `prealert_hospital_id` ?? the decision's `recommended_hospital_id`.
- **Guidance:** a big green banner with the next maneuver's arrow, the distance to it and the instruction ("Turn right
  onto Breiter Weg"), plus a small "Then …" for the one after. Bottom bar: arrival clock, minutes and km left, the
  destination, and the stroke twist: the **lysis window** (4.5 h from last known well) left now and **at arrival**
  (amber in the last 90 min, red if it closes before you get there).
- **Map:** follows the ambulance heading-up with a smooth camera; the route ahead is blue, the driven part grey. Drag
  the map to look around, then **Re-centre**; the route button shows the whole route.
- **Position:** `expo-location` (high accuracy, ~1 s, course + speed), foreground only, asked when the view opens, with
  clear messages if it is declined, blocked or GPS is off. The screen stays on while navigating (`expo-keep-awake`).
- **Off route:** more than ~50 m from the line for 3 fixes → a new route from where you are (at most every 12 s). If
  OSRM is down the backend returns a straight line without turns; the banner says so and the app retries every 30 s.
- **Voice:** English prompts (`expo-speech`, Android TTS) at ~500 m and ~100 m before each maneuver and on arrival.
  The mute button is remembered in the settings; it never mutes the new-case alarm.
- **Simulate drive (demo):** the ambulance button moves a virtual ambulance along the route at 62–80 km/h (30 km/h in
  turns), from the unit's station to the patient, or from the scene to the hospital. A yellow **SIMULATED DRIVE** bar
  shows the whole time. Use it indoors at the pitch.
- **Google Maps fallback:** "Open in Google Maps" (hospital destination only) asks first, then opens
  `google.navigation:q=lat,lng` (else `https://www.google.com/maps/dir/?api=1&destination=lat,lng&travelmode=driving`).
  It hands the destination to Google; the patient's location is never handed over.
- **Privacy:** the route comes from our backend (`GET /api/routing/geometry?steps=1`, which asks OSRM). Positions are
  used for that request only: not stored, and redacted from the backend's access and httpx logs.

**Which map where.** *Expo Go:* the inlined Leaflet in a WebView (OSM raster tiles). Heading-up works by rotating an
oversized map container with a CSS transform around the ambulance's anchor point (leaflet-rotate is GPL-3.0, so it is
not inlined). *Dev build:* `@maplibre/maplibre-react-native` v11 (installed, config plugin in `app.config.ts`) with
OpenFreeMap's free vector style (`https://tiles.openfreemap.org/styles/liberty`) and a 3D camera tilted 55° whose
bearing follows the course. It is loaded through `loadMapLibre()` (guarded like llama.rn), so Expo Go never touches it
and any build without the native module falls back to the WebView map. The MapLibre path is type-checked and bundled
but has not run on a device yet: build the dev client once and try it. If it misbehaves, remove the plugin and the
package; the WebView map is then used everywhere.

## New-case alarm

When a case newly assigned to this unit arrives (WebSocket `case.dispatched` / `case.created` / `case.updated`, or a new
id on the 30 s refetch), the crew page rings **once per case**: a loud, repeating two-tone alarm (an original tone,
`assets/sounds/stroke-alarm.wav`, made by `scripts/build-alarm-sound.mjs`), a long vibration pattern, and a full-screen
red **NEW STROKE ALERT** with the case id, the place, the time since last known well and a distance / drive estimate
from the station. **Acknowledge** stops it; **Start driving** acknowledges and opens the navigation to the patient.
Sound and vibration stop by themselves after 30 s; the alert stays until acknowledged. Cases already there when the
app opens do not ring. The crew page keeps the screen on. Settings → **Test the alarm** plays it for 4 s (volume check).

How it plays: the tone runs in a hidden WebView's `<audio loop>` (no native audio module, so it works in Expo Go), on
Android's media stream: silent / vibrate ringer modes do not mute it, the **media volume** does. If the WebView refuses
to play, text-to-speech says "Stroke alert. New case." instead.

**Limits:** the alarm only works while the app is open in the foreground with the socket connected. A locked phone or
a backgrounded app gets nothing yet. Reliable background alerts need push notifications (FCM via `expo-notifications`)
or a foreground service in the dev build: future work. A local notification while backgrounded (`expo-notifications`)
and `expo-audio` / `expo-haptics` are not installed yet.

## Keeping in sync with the web app

```bash
npm run sync-shared         # copy ../frontend/src/... → src/shared/ (TIB_FRONTEND_SRC to override)
npm run sync-shared:check   # exit 1 if a copy is out of date
npm run typecheck
```

When the web changes a component, port the change to its RN rebuild in `src/components/` (same file name).

## Checks

`npm run typecheck`, `npm run doctor` (expo-doctor), `npx expo export --platform android` (bundles), and the backend's
`pytest tests/test_assistant.py`. Native config: `npx expo config --type introspect` or `npm run prebuild`.

## Privacy

Only synthetic data. The phone stores the backend URL, the unit, model preferences, the navigation mute (AsyncStorage)
and an optional Hugging Face token (SecureStore). Case data, vitals, the chat and GPS positions stay in memory; nothing
is logged. Positions go only to our backend (route requests, not stored); "Open in Google Maps" hands the hospital
destination to Google after asking.
