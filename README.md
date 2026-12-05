# Challenge #5: Time Is Brain: Optimizing the Prehospital Stroke Chain

**Challenge owner:** [Universitätsmedizin Magdeburg, Dr. Jens Neumann (Neurology)](https://www.med.uni-magdeburg.de/)
**Team:** Tiramisu
**Event:** [MedTech & More Hackathon Magdeburg 2026](https://www.stimulate.ovgu.de/Hackathon.html), 3–5 December 2026, Research Campus STIMULATE, Magdeburg

> 🎬 **To understand the project, start with this video: [Time Is Brain: demo video (2 min)](https://drive.google.com/file/d/1WXhPEXHK6N9zvPswX1BCP9rt7cYsaRf6/view?usp=sharing).** It follows one synthetic stroke case from the 112 call to the hospital.

## Challenge description

About 1.9 million neurons die every minute that the brain lacks blood supply. Thrombolysis is available at every stroke unit, but mechanical thrombectomy only at specialized centers. So the most consequential decision is made before any hospital is reached: where does the ambulance drive? **Drip-and-ship** goes to the nearest stroke unit first (fast to thrombolysis, slow to thrombectomy). **Mothership** drives straight to a thrombectomy center (fast to thrombectomy, thrombolysis starts later). Today crews decide with rough rules of thumb.

The goal: build an interactive tool that simulates the prehospital stroke chain for a real region (Saxony-Anhalt) and shows, for any incident location and stroke severity, which routing gets the patient to the right treatment fastest. GDPR conformity is part of the goal: the alert to the hospital should be readable only by the receiving hospital and erasable. A verifiable rescue chain (salted digests on a public ledger) is an optional stretch goal.

**Topics:** #stroke #prehospital-care #route-optimization #geospatial-simulation #triage #privacy #gdpr

## Team

| Name | GitHub | Role |
|---|---|---|
| Ebrahim Abdalla Abdelghany | @ennap3a | AI engineer · Data & clinical scenarios |
| Adarsh Pandey | @adarshpandey2003 | Team lead · Backend |
| Inderpreet Singh | @Inderpreet03 | Privacy & security · Clinical research / domain expert |
| Veer Pratap Singh | @veer-pratapsingh | ML · Frontend · Pitch & presentation |
| Baraa Albunni | @Baraa-Albunni07 | Evaluation & data analysis · Mobile developer |

## Project summary

**Time Is Brain** is a decision aid for the whole prehospital stroke chain in Saxony-Anhalt, from the 112 call to the hospital door:

- **Dispatch:** the call is transcribed locally (Whisper). A local LLM (MedGemma via Ollama) extracts the stroke signs, last-known-well, blood thinners, age and address, and suggests the next question to ask.
- **Ambulance:** the crew scores RACE on scene. A deterministic routing engine compares drip-and-ship and mothership (road and helicopter) and recommends the faster route to the right treatment, with a plain-language "why". The **Tiramisu Crew** Android app adds the new-case alarm, turn-by-turn navigation and a case assistant running MedGemma 4B **on the phone**.
- **Hospital:** the pre-alert is sealed with the receiving hospital's public key and decrypted only in that hospital's browser. Every other hospital sees ciphertext.
- **Region:** a heatmap of the whole state shows where going direct pays off.

**Result on the 208 synthetic handout cases** ([docs/evaluation.md](docs/evaluation.md)): for large-vessel strokes, our rule cuts the median time to thrombectomy by **33 min** (299.5 → 266.3 min) compared with always going to the nearest stroke unit, and **0** thrombolysis-eligible patients miss the 4.5-hour window.

The LLM only extracts facts and phrases questions. The RACE score, the checklist and the routing decision are deterministic, unit-tested Python, and every decision comes with its explanation.

| Folder | What | Stack |
|---|---|---|
| [`backend/`](backend) | API, triage, routing engine, privacy relay, local Whisper speech-to-text, LLM providers | Python 3.12, FastAPI |
| [`frontend/`](frontend) | Web app: Dispatch, Ambulance, Hospital and Region | React 19, Vite, Tailwind, TypeScript |
| [`mobile/`](mobile) | Tiramisu Crew, the Android app for the ambulance crew | React Native, Expo SDK 58, llama.rn |
| [`scripts/`](scripts) | Dev launcher, hospital key generator, travel-time matrix precompute | Python, Node |
| [`docs/`](docs) | Setup guide, API contract, evaluation, privacy note, pitch | |

## How to run

Prerequisites: Windows with PowerShell, Python 3.12, Node.js 22 LTS, Git and [Ollama](https://ollama.com/download). An NVIDIA GPU is recommended; everything also runs on CPU.

Two local models are used. Both run on your own machine, so no call audio or transcript leaves it:

| Used for | Model | Size | Install |
|---|---|---|---|
| Speech-to-text | [Whisper large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo) (faster-whisper) | ~1.6 GB | Downloads automatically on the first backend start |
| Call-fact extraction and case assistant | [MedGemma 2 E4B](https://ollama.com/library/medgemma2) via Ollama | ~6.6 GB | `ollama pull medgemma2:e4b` |

```powershell
git clone https://github.com/Adarshpandey2003/team-tiramisu.git; cd team-tiramisu

ollama pull medgemma2:e4b                                    # local LLM

py -3.12 -m venv backend\.venv                               # backend
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt
copy backend\.env.example backend\.env                       # defaults: Ollama + local Whisper, no API key

cd frontend; npm install; cd ..                              # frontend

backend\.venv\Scripts\python scripts\gen_keys.py             # demo keypairs for the hospitals

python scripts\dev.py                                        # backend :8000 + frontend :5173
```

Open http://localhost:5173 and pick a role. Without a GPU or Ollama, start with `python scripts\dev.py --mock` (offline keyword extractor, no model needed).

**Android app:** install the [APK (v1.0.0, arm64)](https://expo.dev/artifacts/eas/i_mVeZA2rKzCRvgqszOndTPlkZGi2RWnlf0Gq0NSpUE.apk) ([Expo build page](https://expo.dev/accounts/avinash12291/projects/tiramisu-crew/builds/1a806c0e-50fa-4e9f-acae-4bd7a18ea8a4)). It is an Expo development build, so it needs Metro running on the laptop (`cd mobile; npm install; npm start`), and the backend must listen on the Wi-Fi network (`--host 0.0.0.0`). Details: [mobile/README.md](mobile/README.md).

Full setup, configuration, tests and a step-by-step demo walkthrough: [docs/setup.md](docs/setup.md).

## Demo

**Demo video:** [watch on Google Drive](https://drive.google.com/file/d/1WXhPEXHK6N9zvPswX1BCP9rt7cYsaRf6/view?usp=sharing) (about 2 min)

The demo follows one synthetic case through the whole chain: the 112 call at Dispatch, the alarm and navigation on the crew's phone, RACE on scene, the sealed pre-alert, and the hospital opening it. It ends with the evaluation on all 208 handout cases and one-click erasure. To run the same scenario yourself, see the [demo walkthrough](docs/setup.md#demo-walkthrough-three-tabs-plus-region).

## Data and privacy

Never commit credentials, API keys, patient data or other confidential information. Use synthetic or publicly available data only.

All calls, patients, addresses and phone numbers in this project are invented. Hospitals and travel times come from the official handout and OpenStreetMap. How the prototype would stay GDPR-compliant with real data:

- **Processing close to the source:** speech-to-text (Whisper) and the LLM (MedGemma via Ollama) run locally, and the crew assistant runs on the phone. Routing uses a precomputed travel-time matrix, so incident coordinates never leave the system.
- **Data minimization:** the hospital pre-alert carries only RACE, the LVO flag, last-known-well, blood thinners, an age band, the ETA and the strategy. It contains no name, address, phone number or position.
- **Only the receiving hospital can read it:** the alert is sealed with that hospital's public key (X25519 sealed box) and decrypted in its browser. The server never holds a hospital's secret key.
- **Erasable:** one delete removes the case, the ciphertext and the digest salts on every screen.
- **Verifiable chain (stretch goal):** alarm, routing, arrival and treatment are recorded as salted SHA-256 digests on a simulated public ledger; no case content goes on it. Once the salts are erased, the digests can no longer be linked to the case.

Details: [docs/privacy-note.md](docs/privacy-note.md). This is a decision-aid prototype, not a medical device.

## Final submission

1. Push your final code and slides to the `main` branch. Put your presentation or demo slides in [`/presentation/`](presentation/).
2. Open a **Final submission** issue (Issues > New issue > Final submission). Any member of your team can do this, once.

**Deadline: Saturday, 5 December 2026, before the team pitches start at 13:30 (Europe/Berlin).** The exact time will be announced on site.

The state of `main` at the deadline is your submission. After the deadline, the organizers archive the repository, which makes it read-only.

Questions? Contact the organizers on site or see the [organization overview](https://github.com/medtech-hck-stimulate-2026).
