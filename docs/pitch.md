# Time Is Brain: 3-minute pitch

Every number on this page is produced by code. Do not round further or invent new ones. Sources:

- SHOW cases: [scenario-numbers.md](scenario-numbers.md) (`scripts/scenario_numbers.py`)
- 208-case evaluation against the CT ground truth: [evaluation.md](evaluation.md) (`backend/eval/routing_eval.py`, JSON in
  `backend/eval/results/routing_eval.json`)
- triage-extraction eval: [backend/eval/README.md](../backend/eval/README.md)

Setting unless stated otherwise:
- the official handout: 14 centers, 6 of them hubs;
- the `realistic` time profile: DIDO 120, door-to-groin 90 direct and 45 after transfer, door-to-needle 30, 20 min on scene;
- the offline OSRM matrix × 0.85;
- the decision is taken when the ambulance leaves the scene.

"Onset" means last-known-well for wake-up strokes. If the data or `time_profiles.yaml` change, re-run both scripts and update this
page.

## Slide outline

| # | Slide | On screen |
|---|---|---|
| 1 | **Title** | "Time Is Brain: the right stroke center, not just the nearest". Team Tiramisu, MedTech & More Hackathon Magdeburg 2026 |
| 2 | **The dilemma** | Map: nearest stroke unit vs nearest thrombectomy hub. "Drip-and-ship or mothership? RACECAT: no universal winner, it depends on geography and transfer performance." |
| 3 | **SHOW-01 Salzwedel** (live demo) | Helicopter vs ground table (below). Large type: **90.1 min earlier to thrombectomy, lysis 11.6 min later** |
| 4 | **SHOW-02 Harz at night** | No helicopter. Rule: Wernigerode. Expected-time mode: Magdeburg. "We show both, with the break-even." |
| 5 | **The cost side: SHOW-07** | Bernburg is 6 min away, RACE 6 → UKMD, +21.3 min. CT: a seizure, not a stroke. SHOW-08 (a bleed): +17.0 min, but to a hub |
| 6 | **Evaluation: 208 cases vs CT** | Four policies scored against the ground truth (table below). Headline: **LVO median onset-to-groin −33.2 min; lysable strokes +1.0 min to thrombolysis** |
| 7 | **What our result depends on** | DIDO, time profile, 30 min cap, helicopter threshold, p_lvo curve (sensitivity table below) |
| 8 | **Privacy by design** | Alert sealed for the receiving hospital, minimal payload (no name or age), erasure, salted digests |
| 9 | **Next steps + ask** | Mentor decisions, real DIDO data, frontend switches, hub capacity |

## Script (≈ 3:00)

**[0:00–0:15] The dilemma (slide 2)**
> Every minute of stroke costs about 1.9 million neurons. Every stroke unit can give thrombolysis, but only six hospitals in
> Saxony-Anhalt can do thrombectomy. With no CT on scene, the crew has to choose: the nearest unit, or drive past it to a hub.
> The RACECAT trial found no universal winner. Our tool works out the answer for each patient, live, and shows its reasons.

**[0:15–0:55] SHOW-01 Salzwedel (slide 3, live demo)**
> West of Salzwedel. RACE 7, so about a 51 percent chance of a large-vessel occlusion. It is daytime and the helicopter is free.
> The nearest unit, Gardelegen, cannot do thrombectomy. The rule of thumb sends the patient there, then transfers them to
> Magdeburg: groin puncture 218.6 minutes after leaving the scene. We fly direct to Klinikum Magdeburg: groin puncture at
> **128.5 minutes, 90.1 minutes earlier**, with thrombolysis only **11.6 minutes later**.
> Now take the same patient without the helicopter. Going direct by road delays thrombolysis by 39.2 minutes. That is over our
> 30-minute cap, so the rule stops at Gardelegen, and the screen says why.

| SHOW-01, RACE 7 (p_lvo 0.51), realistic | First hospital | Needle | Groin | Onset → groin |
|---|---|---|---|---|
| Helicopter: nearest unit, then transfer | Gardelegen ✈ → KMD ✈ | 56.9 | 218.6 | 287.6 |
| **Helicopter: direct (our recommendation)** | **KMD ✈** | **68.5** | **128.5** | **197.5** |
| Ground: nearest unit, then transfer (**rule**) | Gardelegen → KMD | 72.1 | 248.7 | 317.7 |
| Ground: direct (**expected-time mode**) | KMD | 111.3 | 171.3 | 240.3 |

Times are minutes after leaving the scene; last-known-well was 69 min earlier. CT ground truth: LVO (basilar).

**[0:55–1:20] SHOW-02 Harz at night (slide 4)**
> In the Harz at night, in fog, there is no helicopter. Going direct to Magdeburg saves 95.7 minutes to thrombectomy, but
> thrombolysis comes 35.8 minutes later. Our rule stays at Wernigerode. Our second mode weighs both treatments by the LVO
> probability: 64 percent here, and going direct pays off above 27 percent. So it says Magdeburg. The CT shows an LVO.
> We show both answers. Which one is the default is a clinical decision, and we are asking our mentor to make it.

**[1:20–1:40] The cost side (slide 5)**
> Routing on a score has a price. SHOW-07: RACE 6, Bernburg is 6 minutes away, and we drive to Magdeburg, 21.3 minutes
> further. The CT shows a seizure, not a stroke. SHOW-08 is a bleed: 17.0 minutes extra, but to a hub where neurosurgery is
> likely. We count these costs and show them.

**[1:40–2:15] Evaluation (slide 6)**
> We scored all 208 handout cases against the CT ground truth. The routing code never reads that file. Against "always the
> nearest unit", our rule cuts the **median onset-to-groin time for the 61 LVO patients from 299.5 to 266.3 minutes**.
> The 23 patients it redirects gain **96.1 minutes** each on average, and no patient is slower. The 57 strokes that could be
> lysed lose **1.0 minute** on average, and none of them misses the 4.5-hour window. We send 5 of the 56 mimics and TIAs past
> their local unit. "Always hub" would send 27.

| 208 cases, realistic, helicopter per case | Always nearest unit | Always hub | **RACE rule (ours)** | Expected-time mode |
|---|---|---|---|---|
| LVO (61): median onset → groin, min | 299.5 | 256.1 | **266.3** | 256.1 |
| LVO: groin within 6 h | 43 | 52 | **49** | 51 |
| LVO: mean minutes saved vs nearest | 0.0 | 48.1 | **36.2** | 46.9 |
| Lysable non-LVO (57): mean extra minutes to needle | 0.0 | 7.5 | **1.0** | 2.8 |
| Lysable non-LVO: lysis window lost | 0 | 0 | **0** | 0 |
| Mimic + TIA (56): driven past the nearest unit | 0 | 27 | **5** | 9 |
| Bleeds (22): first door is a hub | 12 | 22 | **17** | 21 |
| All 208: first door is a hub (hub load) | 109 | 208 | **150** | 174 |
| Outcome proxy (0–1, linear decay, higher = better) | 0.265 | 0.306 | **0.299** | 0.311 |

The hindsight oracle, which knows the CT result, scores 0.315 on the outcome proxy. On these 208 cases, RACE ≥ 5 has a
sensitivity of 0.85, a specificity of 0.72 and a PPV of 0.56.

**[2:15–2:35] What it depends on (slide 7)**
> The biggest dependency is door-in-door-out, the time the patient spends at the first hospital before a transfer. At the
> real-world 120 minutes, our rule saves LVO patients 36.2 minutes on average. At the 60-minute target it saves 13.6. The
> 30-minute cap is our own choice. At 45 minutes the saving rises to 43.6, and thrombolysis comes 1.5 minutes later on average.
> The helicopter threshold hardly matters. Each of these is one line in a config file.

| Sensitivity (realistic, RACE rule) | Value | LVO mean saving vs nearest | Non-LVO mean needle delay | Mimic + TIA bypassed |
|---|---|---|---|---|
| DIDO | 60 / 90 / **120** | 13.6 / 24.9 / **36.2** | 1.0 / 1.0 / **1.0** | 5 / 5 / **5** |
| Max extra lysis delay (cap, team choice) | 15 / **30** / 45 | 25.0 / **36.2** / 43.6 | 0.7 / **1.0** / 1.5 | 4 / **5** / 5 |
| Helicopter min. gain (team choice) | 0 / **10** / 20 | 36.0 / **36.2** / 37.1 | 1.1 / **1.0** / 1.0 | 5 / **5** / 5 |
| Time profile `target` (DIDO 60, DTG 60/30) | – | 19.3 | 1.0 | 5 |

The p_lvo curve affects only the expected-time mode. It is built from the handout's sensitivity 0.84, specificity 0.73 and
25 % prevalence, logistic in RACE. At DIDO 60 the rule beats always-hub on the outcome proxy (0.308 vs 0.306).

**[2:35–2:55] Privacy (slide 8)**
> Routing runs on an offline matrix, so incident locations never leave the system. The pre-alert is sealed with the receiving
> hospital's public key, and only that hospital can open it. It carries the RACE score, last-known-well, anticoagulants and the
> arrival time. There is no name, no address and no age. One delete erases the case, the ciphertext and the digest salts. After
> that, the public digests can no longer be linked to anyone.

**[2:55–3:00] Close**
> Salzwedel: 90 minutes sooner to thrombectomy. Across all 208 cases: 33 minutes off the LVO median, for 1 minute of thrombolysis.
> Thank you.

## How it works (backup slide)

- **No AI makes the routing decision.** A deterministic engine (`backend/app/routing/engine.py`) always computes both strategies
  and explains its recommendation in 3–6 plain sentences. Every decision records the `constants_version` it used.
- **Two decision modes:**
  - `rule` (default): with RACE ≥ 5, go direct if that reaches groin puncture sooner **and** delays the needle by ≤ 30 min,
    or if lysis is impossible anyway.
  - `expected`: minimise p_lvo · groin + (1 − p_lvo) · needle.
  - Shared guard in both modes: never give up a still-possible thrombolysis because of a score.
- **Travel times:** a precomputed OSRM matrix (2,295 grid points every 3 km, plus hospital-to-hospital transfers) × 0.85 for
  blue-light driving. Helicopter leg = 10 min dispatch + km / 220 km/h + 5 min landing. It is used only when it beats the road by
  ≥ 10 min. Region heatmap at RACE 7, LKW 60: 741 of 2,295 cells favour going direct.
- **The LLM only extracts fields** from the emergency call. On 24 synthetic calls (152 checks), the local model (Ollama
  `medgemma2:e4b`) scored 152/152 at 2.04 s mean latency. No transcript leaves the machine.<!-- TODO: update with the measured medgemma2 run -->

## What our result depends on (slide 7, full list)

| Dependency | Where | Effect |
|---|---|---|
| DIDO at the first unit (handout: target 60, real median "often > 120") | `time_profiles.yaml` | Largest lever: LVO saving 13.6 → 36.2 min (DIDO 60 → 120) |
| Door-to-groin (direct 60–90, transfer 30–45) | profile `target` / `realistic` | Rule saving 19.3 (target) vs 36.2 (realistic) |
| 30 min cap on extra lysis delay (**team choice**) | `max_needle_delay_min` | Cap 15 → 25.0, cap 45 → 43.6 min LVO saving. A 45 min cap flips SHOW-01 (ground) and SHOW-02 to direct |
| Helicopter threshold 10 min and liftoff covering the approach (**team choices**) | `helicopter_min_gain_min` | Small (36.0–37.1) |
| p_lvo curve from RACE (handout sens/spec, logistic) | `lvo_*` in YAML, `lvo.py` | Expected-time mode only. Not fitted on the ground truth |
| RACE ≥ 5 accuracy (synthetic: sens 0.85 / spec 0.72) | handout generator | Every false positive is a bypass. Under the rule: 5 mimics, 8 non-LVO, 5 bleeds |
| Synthetic cases and onset-to-call times (log-normal, median 60 min) | handout | Absolute minutes. Differences between policies are more robust |
| Matrix car times × 0.85 (2–4 % pessimistic vs live OSRM) | `travel_matrix.json` | Absolute minutes. Both strategies share the bias, so savings are less affected |

Not modelled:
- **Hub capacity.** The rule sends 150 of 208 patients to a hub first, nearest-unit routing 109.
- **In-hospital delays by time of day.**
- **Re-routing en route.**
- **Imaging-based selection beyond 6 h.**

## Next steps (slide 9)

1. **Mentor decisions:** rule or expected-time mode as the default; whether the 30 min cap is clinically right; a realistic DIDO
   for the region (see [mentor-questions.md](mentor-questions.md)).
2. Calibrate DIDO, door-to-groin times and helicopter bases and availability with regional registry data, then re-run
   `routing_eval.py`.
3. **Frontend:** profile, mode and helicopter switches, and a SHOW-case loader. The backend case flow already carries
   `helicopter_available`, `time_profile`, `decision_mode` and `response_min` (api-contract.md, follow-up 10).
4. Model hub capacity and re-routing en route. Measure a local LLM (Gemma 3n) on the triage eval.
5. **Production privacy:** per-role authentication, hospital keys on a smartcard, an HSM or the TI PKI, a real Hedera topic,
   and a DPIA.

## Honest limitations

- All 208 cases are synthetic (handout seed 20261204). The outcome proxy is a linear index, not mRS.
- The decision is taken once, at the scene. Anticoagulation is unknown on scene, so routing assumes lysis is possible.
- **Prototype security:** cases are kept in memory, there is no authentication, and the ledger is simulated.

## Demo checklist (before going on stage)

- `python scripts\dev.py` is running (backend `:8000`) with `ROUTING_PROVIDER=matrix` and `INCLUDE_EXTENSION_HOSPITALS=false`.
- **SHOW-01 numbers live:** `GET /api/scenarios/SHOW-01/decision?profile=realistic&mode=rule` gives the helicopter row, and
  `...&helicopter=false` the ground row. For SHOW-02, add `&mode=expected`.
- **Case flow:** create the case with `helicopter_available: true, time_profile: "realistic", decision_mode: "rule"` (the backend
  supports this). If the frontend does not send these fields yet, the case decides **ground-only and recommends Gardelegen**.
  In that case, use the scenario decision view for the helicopter row.
- The Hospital tab for `KMD` has `backend/keys/KMD.key` loaded. A second hospital tab (e.g. `GA`) shows the lock.
- If anything in `backend/data/` changed, re-run `cd backend && .venv/Scripts/python eval/routing_eval.py`. The numbers above
  must match its output.
