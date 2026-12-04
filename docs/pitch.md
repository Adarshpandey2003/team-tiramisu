# Time Is Brain: 3-minute pitch

The numbers below come from [scenario-numbers.md](scenario-numbers.md) (deterministic engine, `matrix` provider, `constants_version` `81a7de8d6449`) and [backend/eval/README.md](../backend/eval/README.md). If the hospital data or the time constants change, re-run the scenarios and update this page. Do not round any number further than shown here.

## Slide outline

| # | Slide | On screen |
|---|---|---|
| 1 | **Title** | "Time Is Brain: the right stroke center, not just the nearest". Team Tiramisu, MedTech & More Hackathon Magdeburg 2026 |
| 2 | **Problem** | "1.9 million neurons per minute" (Saver, *Stroke* 2006). Altmark map: nearest stroke unit vs nearest thrombectomy center. "Rule of thumb today: drive to the nearest hospital." |
| 3 | **Our tool: 4 screens** | Screenshots: Dispatch · Ambulance · Hospital · Region (the `design/stitch/*.png` files or live screenshots) |
| 4 | **Live demo** | Dispatch → Ambulance → Hospital (three tabs), ~60 s |
| 5 | **Salzwedel scenario** | The two-row table (needle / groin), with **+101.7 min to thrombectomy** in large type |
| 6 | **Not always "go big"** | Harz fallback (+109.7 min) and mild Stendal (stays local). Region heatmap: 679 of 2,295 cells favour going direct at RACE 7 |
| 7 | **How the numbers are computed** | Precomputed OSRM matrix + time constants (YAML) + deterministic rule. The LLM only extracts fields |
| 8 | **AI triage eval** | DeepSeek 152/152 fields, 1.9 s mean. Offline mock 142/152. Gemma 3n local: next |
| 9 | **Privacy by design** | Data-flow table: sealed box to the receiving hospital, minimised payload, erasure, salted digests |
| 10 | **Limitations and next steps** | Honest list (below) |

## Script (≈ 3:00)

**[0:00–0:25] Problem (slide 2)**
> A large-vessel stroke costs about 1.9 million neurons every minute it goes untreated. Two treatments race against that clock. Thrombolysis is available at any stroke unit. Thrombectomy, the only effective treatment for a large-vessel occlusion, is available only at a few centers. In rural Saxony-Anhalt the nearest stroke unit is often *not* a thrombectomy center. Today the paramedic decides by rule of thumb, usually "nearest hospital", and the patient then waits for a secondary transfer.

**[0:25–0:45] Our tool (slide 3)**
> Time Is Brain is a routing decision aid with four screens. **Dispatch** turns the emergency call into structured fields while the caller is still talking. **Ambulance** scores RACE and gets a recommendation with the reasons. **Hospital** receives an encrypted pre-alert that only it can read. **Region** shows the whole state at once.

**[0:45–1:45] Demo and Salzwedel scenario (slides 4–5)**
> A synthetic call from Salzwedel in the Altmark. A 78-year-old man has aphasia, right-sided weakness and gaze deviation. The symptoms started suddenly about 40 minutes before the call. The transcript fills the fields and the dispatcher dispatches the Salzwedel ambulance. On scene the crew scores **RACE 7**, so a large-vessel occlusion is suspected.
>
> Salzwedel has no stroke unit. The nearest one is **Uelzen**, across the border in Lower Saxony, **55 min** away, and it does not do thrombectomy. The rule of thumb drives to Uelzen. Lysis starts at **85 min**, but thrombectomy only after a transfer to Lüneburg, at **244 min**.
>
> Our tool recommends going **direct to Lüneburg**, **83 min** away. Thrombectomy starts at **143 min**. That is **102 minutes earlier**, about one hour forty, and thrombolysis comes only **28 minutes later**, within the accepted 30-minute limit. The screen shows exactly this explanation in plain words.
>
> The pre-alert is sealed for Lüneburg. Lüneburg opens it in its browser. Uelzen sees that an alert exists, but only as a lock.

| Salzwedel, RACE 7, LKW 60 min, phase `scene` | First hospital | Drive | Needle | Groin |
|---|---|---|---|---|
| Baseline: nearest stroke unit, then transfer | Uelzen → Lüneburg | 54.7 (+ 39.7 transfer) | **84.7** | **244.4** |
| **Recommended: direct (mothership)** | Lüneburg | 82.7 | **112.7** | **142.7** |
| Difference | | | −28.1 (lysis later) | **+101.7 earlier** |

Robustness: live OSRM gives **+101.6 min** and haversine **+99.3 min**. Sensitivity checks: if Lüneburg is not counted as a thrombectomy center, the patient goes direct to Braunschweig and saves **152 min**. Direct to Magdeburg (KMD) would save about **94 min**, but the engine does not pick it because the extra needle delay (35 min) is above the 30-minute limit.

**[1:45–2:05] Not always "go big" (slide 6)**
> The same rule inside the state: in the **Harz (Hasselfelde)** at RACE 7, going direct to Bernburg instead of Wernigerode and then Braunschweig saves **109.7 min** to thrombectomy, with thrombolysis **28.5 min** later. A **mild stroke in Stendal** (RACE 3) stays at the local stroke unit, because lysis comes 42 minutes sooner there. The Region view shows the whole state at RACE 7: **679 of 2,295** grid cells favour going direct. They cluster in the Altmark, the Harz and the edges.

| Harz (Hasselfelde), RACE 7, LKW 60 min | Needle | Groin |
|---|---|---|
| Baseline: Wernigerode → Braunschweig | 68.5 | 236.6 |
| **Recommended: direct to Bernburg** | 96.9 | 126.9 |
| Difference | −28.5 | **+109.7** |

**[2:05–2:25] How the numbers are computed (slide 7)**
> No AI makes the routing decision. Drive times come from a travel-time matrix that we precomputed once from the public OSRM road router. It covers 2,295 grid points every 3 km across the state, 21 hospitals including the ones across the border, and a hospital-to-hospital transfer matrix. The lookup runs offline, so incident coordinates never leave the system. Clinical times are a YAML file that the organisers can edit. Every decision records which version it used.

Time constants (`backend/data/time_constants.yaml`, minutes):

| Constant | Value |
|---|---|
| Response to scene | 12 |
| On scene | 20 |
| Door-to-needle (any stroke unit) | 30 |
| Door-to-groin, direct arrival | 60 |
| Door-to-groin after transfer | 45 |
| Door-in-door-out at the first stroke unit | 90 |
| Transfer overhead | 15 |
| Ambulance speed factor | 1.0 (civilian car times, no blue lights) |
| Max accepted extra needle delay to go direct | 30 |
| Lysis window | 270 (4.5 h) |
| Thrombectomy window | 1440 (24 h; > 360 needs advanced imaging) |
| RACE LVO threshold | 5 |

Rule: RACE < 5 → nearest stroke unit (fastest needle). RACE ≥ 5 → go direct if that reaches groin puncture earlier **and** delays lysis by ≤ 30 min, or if lysis is not possible (outside 4.5 h, or on anticoagulants).

**[2:25–2:40] AI triage eval (slide 8)**
> The LLM does one job: it extracts fields from the call and phrases the next question. We evaluated it on 24 synthetic English-language calls with 152 field checks. DeepSeek scored **152 of 152**, with valid JSON every time, at **2.0 s mean and 2.3 s p95** latency with reasoning switched off. Reasoning made it slower (13–16 s mean) and no more accurate. DeepSeek is a cloud API outside the EU, so we use it **only in development with synthetic data**. The production target is **Gemma 3n running locally in Ollama**, behind the same interface and switched by config. Its eval row is the next step. An offline keyword fallback also scores 152 of 152 (its rules were written against these calls), so the demo works with no network at all.

| Provider | Field accuracy | Fully correct calls | JSON valid | Latency mean / p95 |
|---|---|---|---|---|
| DeepSeek `deepseek-v4-pro`, reasoning off (dev only) | 152/152 (100 %) | 24/24 | 100 % | 1.93 s / 2.34 s |
| Offline mock (keyword rules, safety net) | 142/152 (93.4 %) | 16/24 | 100 % | 0.00 s / 0.01 s |
| Gemma 3n `gemma3n:e4b` via Ollama (local, production target) | not measured yet | | | |

Caveat: the team wrote these 24 transcripts. They are clean and short, so 100 % means "no obvious failure", not clinical validity.

**[2:40–2:55] Privacy (slide 9)**
> The hospital gets only what it needs: RACE, LVO flag, last-known-well, anticoagulants, an age band and the ETA. No name, address or phone number. The alert is sealed with the hospital's public key, and its secret key never touches our server. One delete erases the case, the ciphertext and the digest salts. The salted digests on a public ledger then become unlinkable, which is how an immutable ledger and the right to erasure can coexist. Details are in [privacy-note.md](privacy-note.md).

**[2:55–3:00] Close**
> In Salzwedel: one hour forty minutes sooner to thrombectomy. Thank you.

## Honest limitations (slide 10, left)

- **Hospital data is unverified.** All 21 hospitals have `verified=false`. They were compiled from the DSG directory (11/2026) and hospital websites. Thrombectomy capability at Lüneburg and Braunschweig is assumed from their supraregional status. The Salzwedel result depends on Lüneburg; the sensitivity check above covers the case where it is excluded.
- **Time constants are defaults**, not measured Saxony-Anhalt values (DTN, DIDO, transfer overhead). They are one YAML edit away from the organisers' numbers.
- **Drive times are civilian car times** without blue lights. The matrix is pessimistic in absolute terms (+3 % to +21 % vs live OSRM; the Harz is the worst). Minutes *saved* are robust (Salzwedel: 101.7 matrix vs 101.6 live). Straight-line haversine flips the Harz decision, which is why the demo uses the road matrix.
- The 4.5 h / 30 min thresholds are one simplified rule. The tool does not model imaging-based selection beyond 6 h, center capacity or helicopter transport.
- **The triage eval is small** (24 synthetic calls written by the team). Gemma 3n is not measured yet.
- **Prototype security:** cases are in memory, there is no authentication, and the WebSocket rooms trust the URL. The ledger is simulated.

## Next steps (slide 10, right)

1. Swap in the organisers' hospital list and time constants, verify thrombectomy capability, re-run the scenarios.
2. Run the eval on Gemma 3n locally. Fine-tune it on synthetic calls with LoRA if needed, and plug it in via `LLM_MODEL`.
3. Calibrate the ambulance speed factor and the time constants against real dispatch data. Use a finer grid (1–2 km).
4. Self-hosted routing engine, local speech-to-text (Whisper), authentication per role (OIDC/mTLS), hospital keys on smartcard or HSM.
5. A real Hedera HCS topic for the event digests. A DPIA and a clinical evaluation with Universitätsmedizin Magdeburg.

## Demo checklist (before going on stage)

- `python scripts\dev.py` is running. The badge shows the intended model. Use `--mock` if the network is unreliable.
- Dispatch is on **scripted replay** with the Salzwedel call. The microphone is not needed.
- The Hospital tab for `LG` has `backend/keys/LG.key` loaded. A second tab for `UEL` shows the 🔒.
- The Region tab is on RACE 7 / LKW 60, with the Salzwedel scenario ready.
