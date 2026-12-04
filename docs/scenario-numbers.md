# Scenario numbers (handout-aligned, 2026-12-04)

All numbers come from the deterministic engine (`backend/app/routing/engine.py`); no LLM is involved, and the
CT ground truth (`ground-truth.csv`) is never read. Regenerate the tables with
`cd backend && .venv/Scripts/python ../scripts/scenario_numbers.py`. Scored against the CT ground truth over all 208 cases: [evaluation.md](evaluation.md).

- **Cases:** the eight hand-written dilemmas `SHOW-01..08` of the official handout (`backend/data/handouts/scenarios.csv`).
- **Hospitals:** the 14 handout centers (`backend/data/hospitals.json`, six thrombectomy hubs: UKH, BGH, MMH, UKMD, KMD, DE;
  Bernburg is a stroke unit only). Cross-border extension hospitals are OFF (`INCLUDE_EXTENSION_HOSPITALS=false`).
- **Routing provider:** `matrix` (default) = `backend/data/travel_matrix.json`, regenerated 2026-12-04 from the public OSRM
  server (car profile): 2,295 grid points (3 km) × 24 hospitals (14 handout + 10 extension) + hospital × hospital transfers.
  Road times × **0.85** (blue-light driving, handout: "10–20 % faster than the routing estimate").
- **Helicopter** (only where the case has `helicopter_available=true`): 10 min dispatch/liftoff + straight-line km / 220 km/h
  + 5 min landing-to-door; a leg flies only if that beats the best road option by ≥ 10 min.
- **Time profiles** (`backend/data/time_profiles.yaml`, from `time-targets.json`):

| | on scene | DTN | DTG direct | DTG transfer | DIDO | transfer overhead |
|---|---|---|---|---|---|---|
| `target` | 15 | 30 | 60 | 30 | 60 | 0 (inside DIDO) |
| `realistic` (default) | 20 | 30 (guideline max 60) | 90 | 45 | 120 | 0 (inside DIDO) |

- **Decision point:** phase `scene` (t0 = ambulance leaves the scene). LKW at t0 = `last_known_well_to_call_min` +
  `ambulance_response_min` + on-scene time of the profile. All times in the tables are minutes from t0.
- **Modes:** `rule` (default; RACE ≥ 5 → go direct if it saves groin time and delays the needle by ≤ 30 min) and
  `expected` (minimise p_lvo·groin + (1 − p_lvo)·needle). p_lvo from RACE (handout sens 0.84 / spec 0.73 at ≥ 5,
  prevalence 25 %, logistic in the score, see `app/routing/lvo.py`):

| RACE | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|---|
| p_lvo | 0.03 | 0.04 | 0.07 | 0.11 | 0.17 | 0.26 | 0.38 | 0.51 | 0.64 | 0.75 |

MS = mothership (direct to a hub), DS = drip-and-ship / nearest stroke unit, ✈ = first leg by helicopter. For SHOW-03 and
SHOW-05 the nearest stroke unit *is* a hub (UKMD, Dessau), so both strategies are the same hospital ("DS" there means "go
to the nearest unit, which also does thrombectomy").

### SHOW-01..08 summary

| Case | Situation | RACE (p_lvo) | Heli | realistic / rule | realistic / expected | target / rule | target / expected |
|---|---|---|---|---|---|---|---|
| SHOW-01 | Northern Altmark, no hub nearby | 7 (0.51) | yes | MS KMD ✈ | MS KMD ✈ | MS KMD ✈ | MS KMD ✈ |
| SHOW-02 | Harz at night | 8 (0.64) | no | DS WR | MS UKMD | DS WR | MS UKMD |
| SHOW-03 | Close to the hub | 9 (0.75) | yes | DS UKMD | DS UKMD | DS UKMD | DS UKMD |
| SHOW-04 | Southern border, two states away | 5 (0.26) | no | MS BGH | MS BGH | MS BGH | MS BGH |
| SHOW-05 | Mild stroke, far east | 3 (0.11) | yes | DS DE ✈ | DS DE ✈ | DS DE ✈ | DS DE ✈ |
| SHOW-06 | Wake-up stroke | 8 (0.64) | no | MS KMD | MS KMD | MS KMD | MS KMD |
| SHOW-07 | Looks like LVO, is not | 6 (0.38) | yes | MS UKMD | MS UKMD | MS UKMD | MS UKMD |
| SHOW-08 | Bleeding, not clot | 8 (0.64) | no | MS UKMD | MS UKMD | MS UKMD | MS UKMD |

### SHOW-01..08 numbers (rule mode; minutes from leaving the scene)

| Case | Profile | Transport | A: drip-and-ship needle / groin | B: mothership needle / groin | Groin saved by B | Needle delay of B | Flags |
|---|---|---|---|---|---|---|---|
| SHOW-01 | realistic | heli | GA✈→KMD✈ 56.9 / 218.6 | KMD✈ 68.5 / 128.5 | 90.1 | 11.6 | – |
| SHOW-01 | realistic | ground | GA→KMD 72.1 / 248.7 | KMD 111.3 / 171.3 | 77.4 | 39.2 | – |
| SHOW-01 | target | heli | GA✈→KMD✈ 56.9 / 143.6 | KMD✈ 68.5 / 98.5 | 45.1 | 11.6 | – |
| SHOW-01 | target | ground | GA→KMD 72.1 / 173.7 | KMD 111.3 / 141.3 | 32.4 | 39.2 | – |
| SHOW-02 | realistic | ground | WR→UKMD 50.8 / 242.3 | UKMD 86.6 / 146.6 | 95.7 | 35.8 | – |
| SHOW-02 | target | ground | WR→UKMD 50.8 / 167.3 | UKMD 86.6 / 116.6 | 50.7 | 35.8 | – |
| SHOW-03 | realistic | heli | UKMD 50.6 / 110.6 | UKMD 50.6 / 110.6 | 0.0 | 0.0 | – |
| SHOW-03 | realistic | ground | UKMD 50.6 / 110.6 | UKMD 50.6 / 110.6 | 0.0 | 0.0 | – |
| SHOW-03 | target | heli | UKMD 50.6 / 80.6 | UKMD 50.6 / 80.6 | 0.0 | 0.0 | – |
| SHOW-03 | target | ground | UKMD 50.6 / 80.6 | UKMD 50.6 / 80.6 | 0.0 | 0.0 | – |
| SHOW-04 | realistic | ground | NMB→BGH 60.6 / 237.9 | BGH 76.3 / 136.3 | 101.6 | 15.7 | – |
| SHOW-04 | target | ground | NMB→BGH 60.6 / 162.9 | BGH 76.3 / 106.3 | 56.6 | 15.7 | – |
| SHOW-05 | realistic | heli | DE✈ 59.5 / 119.5 | DE✈ 59.5 / 119.5 | 0.0 | 0.0 | – |
| SHOW-05 | realistic | ground | DE 94.1 / 154.1 | DE 94.1 / 154.1 | 0.0 | 0.0 | – |
| SHOW-05 | target | heli | DE✈ 59.5 / 89.5 | DE✈ 59.5 / 89.5 | 0.0 | 0.0 | – |
| SHOW-05 | target | ground | DE 94.1 / 124.1 | DE 94.1 / 124.1 | 0.0 | 0.0 | – |
| SHOW-06 | realistic | ground | SDL→KMD – / 214.9 | KMD – / 133.5 | 81.4 | – | onset_unknown_using_last_known_well, lysis_window_closed, late_window_requires_advanced_imaging |
| SHOW-06 | target | ground | SDL→KMD – / 139.9 | KMD – / 103.5 | 36.4 | – | onset_unknown_using_last_known_well, lysis_window_closed, late_window_requires_advanced_imaging |
| SHOW-07 | realistic | heli | BBG→UKMD 35.7 / 202.9 | UKMD 57.0 / 117.0 | 85.9 | 21.3 | – |
| SHOW-07 | realistic | ground | BBG→UKMD 35.7 / 202.9 | UKMD 57.0 / 117.0 | 85.9 | 21.3 | – |
| SHOW-07 | target | heli | BBG→UKMD 35.7 / 127.9 | UKMD 57.0 / 87.0 | 40.9 | 21.3 | – |
| SHOW-07 | target | ground | BBG→UKMD 35.7 / 127.9 | UKMD 57.0 / 87.0 | 40.9 | 21.3 | – |
| SHOW-08 | realistic | ground | WR→UKMD 53.0 / 244.6 | UKMD 70.0 / 130.0 | 114.6 | 17.0 | – |
| SHOW-08 | target | ground | WR→UKMD 53.0 / 169.6 | UKMD 70.0 / 100.0 | 69.6 | 17.0 | – |

### SHOW-01: Northern Altmark, no hub nearby


**Profile `realistic`** (`realistic:b96e53986ca0`), LKW at the scene decision point = 35 + 14 response + 20 on scene = **69 min**

| Transport | Strategy | First hospital (mode) | First leg | Transfer (mode) | Needle | Groin | Onset→groin | E[treat] | Rule | Expected |
|---|---|---|---|---|---|---|---|---|---|---|
| helicopter available | drip_and_ship | GA (air) → KMD | 26.9 | 26.7 (air) | 56.9 | 218.6 | 287.6 | 139.2 |  |  |
| helicopter available | mothership | KMD (air) | 38.5 | – | 68.5 | 128.5 | 197.5 | 99.1 | **✔** | **✔** |
| ground only | drip_and_ship | GA (ground) → KMD | 42.1 | 41.6 (ground) | 72.1 | 248.7 | 317.7 | 162.0 | **✔** |  |
| ground only | mothership | KMD (ground) | 81.3 | – | 111.3 | 171.3 | 240.3 | 141.8 |  | **✔** |

Rule-mode explanation (helicopter):
1. RACE 7 (>= 5, p(LVO) ~51%): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Altmark-Klinikum Gardelegen is 27 min away by helicopter: thrombolysis at ~57 min, thrombectomy after helicopter transfer to Klinikum Magdeburg gGmbH at ~219 min.
3. Nearest thrombectomy center Klinikum Magdeburg gGmbH is 39 min away by helicopter: thrombolysis at ~69 min, thrombectomy at ~129 min.
4. Going direct to Klinikum Magdeburg gGmbH saves 90 min to thrombectomy and delays thrombolysis by only 12 min (accepted limit 30 min).
5. Onset 69 min ago: thrombolysis window open until 201 min from now.
6. Helicopter legs: 10 min dispatch/liftoff + flight at 220 km/h + 5 min landing to door.

Rule-mode explanation (ground):
1. RACE 7 (>= 5, p(LVO) ~51%): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Altmark-Klinikum Gardelegen is 42 min away: thrombolysis at ~72 min, thrombectomy after transfer to Klinikum Magdeburg gGmbH at ~249 min.
3. Nearest thrombectomy center Klinikum Magdeburg gGmbH is 81 min away: thrombolysis at ~111 min, thrombectomy at ~171 min.
4. Going direct would save 77 min to thrombectomy but delay thrombolysis by 39 min, more than the accepted 30 min: stop at Altmark-Klinikum Gardelegen first.
5. Onset 69 min ago: thrombolysis window open until 201 min from now.

**Profile `target`** (`target:b96e53986ca0`), LKW at the scene decision point = 35 + 14 response + 15 on scene = **64 min**

| Transport | Strategy | First hospital (mode) | First leg | Transfer (mode) | Needle | Groin | Onset→groin | E[treat] | Rule | Expected |
|---|---|---|---|---|---|---|---|---|---|---|
| helicopter available | drip_and_ship | GA (air) → KMD | 26.9 | 26.7 (air) | 56.9 | 143.6 | 207.6 | 101.0 |  |  |
| helicopter available | mothership | KMD (air) | 38.5 | – | 68.5 | 98.5 | 162.5 | 83.8 | **✔** | **✔** |
| ground only | drip_and_ship | GA (ground) → KMD | 42.1 | 41.6 (ground) | 72.1 | 173.7 | 237.7 | 123.9 | **✔** | **✔** |
| ground only | mothership | KMD (ground) | 81.3 | – | 111.3 | 141.3 | 205.3 | 126.6 |  |  |

Rule-mode explanation (helicopter):
1. RACE 7 (>= 5, p(LVO) ~51%): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Altmark-Klinikum Gardelegen is 27 min away by helicopter: thrombolysis at ~57 min, thrombectomy after helicopter transfer to Klinikum Magdeburg gGmbH at ~144 min.
3. Nearest thrombectomy center Klinikum Magdeburg gGmbH is 39 min away by helicopter: thrombolysis at ~69 min, thrombectomy at ~99 min.
4. Going direct to Klinikum Magdeburg gGmbH saves 45 min to thrombectomy and delays thrombolysis by only 12 min (accepted limit 30 min).
5. Onset 64 min ago: thrombolysis window open until 206 min from now.
6. Helicopter legs: 10 min dispatch/liftoff + flight at 220 km/h + 5 min landing to door.

Rule-mode explanation (ground):
1. RACE 7 (>= 5, p(LVO) ~51%): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Altmark-Klinikum Gardelegen is 42 min away: thrombolysis at ~72 min, thrombectomy after transfer to Klinikum Magdeburg gGmbH at ~174 min.
3. Nearest thrombectomy center Klinikum Magdeburg gGmbH is 81 min away: thrombolysis at ~111 min, thrombectomy at ~141 min.
4. Going direct would save 32 min to thrombectomy but delay thrombolysis by 39 min, more than the accepted 30 min: stop at Altmark-Klinikum Gardelegen first.
5. Onset 64 min ago: thrombolysis window open until 206 min from now.

### SHOW-02: Harz at night


**Profile `realistic`** (`realistic:b96e53986ca0`), LKW at the scene decision point = 20 + 16 response + 20 on scene = **56 min**

| Transport | Strategy | First hospital (mode) | First leg | Transfer (mode) | Needle | Groin | Onset→groin | E[treat] | Rule | Expected |
|---|---|---|---|---|---|---|---|---|---|---|
| ground only | drip_and_ship | WR (ground) → UKMD | 20.8 | 56.6 (ground) | 50.8 | 242.3 | 298.3 | 173.0 | **✔** |  |
| ground only | mothership | UKMD (ground) | 56.6 | – | 86.6 | 146.6 | 202.6 | 124.9 |  | **✔** |

Rule-mode explanation (ground):
1. RACE 8 (>= 5, p(LVO) ~64%): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Harzklinikum Dorothea Christiane Erxleben Wernigerode is 21 min away: thrombolysis at ~51 min, thrombectomy after transfer to Universitätsklinikum Magdeburg A.ö.R. at ~242 min.
3. Nearest thrombectomy center Universitätsklinikum Magdeburg A.ö.R. is 57 min away: thrombolysis at ~87 min, thrombectomy at ~147 min.
4. Going direct would save 96 min to thrombectomy but delay thrombolysis by 36 min, more than the accepted 30 min: stop at Harzklinikum Dorothea Christiane Erxleben Wernigerode first.
5. Onset 56 min ago: thrombolysis window open until 214 min from now.

**Profile `target`** (`target:b96e53986ca0`), LKW at the scene decision point = 20 + 16 response + 15 on scene = **51 min**

| Transport | Strategy | First hospital (mode) | First leg | Transfer (mode) | Needle | Groin | Onset→groin | E[treat] | Rule | Expected |
|---|---|---|---|---|---|---|---|---|---|---|
| ground only | drip_and_ship | WR (ground) → UKMD | 20.8 | 56.6 (ground) | 50.8 | 167.3 | 218.3 | 125.1 | **✔** |  |
| ground only | mothership | UKMD (ground) | 56.6 | – | 86.6 | 116.6 | 167.6 | 105.8 |  | **✔** |

Rule-mode explanation (ground):
1. RACE 8 (>= 5, p(LVO) ~64%): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Harzklinikum Dorothea Christiane Erxleben Wernigerode is 21 min away: thrombolysis at ~51 min, thrombectomy after transfer to Universitätsklinikum Magdeburg A.ö.R. at ~167 min.
3. Nearest thrombectomy center Universitätsklinikum Magdeburg A.ö.R. is 57 min away: thrombolysis at ~87 min, thrombectomy at ~117 min.
4. Going direct would save 51 min to thrombectomy but delay thrombolysis by 36 min, more than the accepted 30 min: stop at Harzklinikum Dorothea Christiane Erxleben Wernigerode first.
5. Onset 51 min ago: thrombolysis window open until 219 min from now.

## Reading the results

- **SHOW-01 Salzwedel.** With the helicopter (daylight, overcast) every profile/mode flies **direct to Klinikum Magdeburg
  (KMD)**: groin 128.5 vs 218.6 min (realistic), thrombolysis only 11.6 min later. **Ground only**, the rule mode stops at
  Gardelegen because going direct delays thrombolysis by 39 min (> 30 min cap), even though it saves 77 min to groin in the
  realistic profile. The expected-time mode goes direct in `realistic` (break-even p_lvo 0.34 < 0.51) but not in `target`
  (break-even 0.55: with a 60 min DIDO the transfer penalty is small). This is the RACECAT point: the answer depends on
  geography *and* on the region's transfer performance.
- **SHOW-02 Harz at night (no helicopter).** Wernigerode is 21 min away, UKMD 57 min. Going direct saves 96 min to groin
  (realistic) / 51 min (target) but delays thrombolysis by 36 min → rule mode: **Wernigerode**; expected mode: **UKMD**
  (break-even p_lvo 0.27 / 0.41, RACE 8 → 0.64). Caveat: the exact handout point snaps in live OSRM to a forest track 355 m away
  (45.5 min to Wernigerode for 23 km); the matrix uses the nearby road grid points (24.4 min raw). The needle delay is
  ~35 min either way, so the recommendation is the same.
- **SHOW-03 Schönebeck.** Control case: UKMD is the nearest unit and a hub; no helicopter (air would save < 10 min).
- **SHOW-04 Zeitz.** RACE 5 (p_lvo 0.26): direct to **BG Klinikum Bergmannstrost Halle** saves 102 / 57 min to groin for
  16 min later thrombolysis → MS in all modes. With `INCLUDE_EXTENSION_HOSPITALS=true` the nearest unit becomes SRH Gera
  (Thuringia, thrombectomy assumed), 55.6 / 115.6 needle / groin.
- **SHOW-05 Jessen.** RACE 3: nearest unit = **Dessau** (also a hub); the helicopter brings thrombolysis forward by 35 min
  (59.5 vs 94.1).
- **SHOW-06 Wake-up stroke.** LKW 470 min before the call → 499 min at the scene (realistic): no thrombolysis; groin at
  KMD 133.5 min → 633 min after LKW = **late window (> 6 h, ≤ 24 h)**, flagged `late_window_requires_advanced_imaging`;
  direct to the hub saves 81 min vs Stendal + transfer → **MS KMD** in all modes.
- **SHOW-07 Bernburg mimic.** RACE 6 → MS UKMD (86 min groin saving, 21 min later thrombolysis). Ground truth is a mimic:
  this is the cost side of routing on the score (Bernburg itself is 6 min away). The helicopter is not used (air to Dessau
  would only save ~3 min against the road to UKMD).
- **SHOW-08 Halberstadt hemorrhage.** RACE 8 → MS UKMD. The field cannot know it is a bleed; a hub with neurosurgery is
  not a bad destination for it either.

### Profiles change minutes, rarely the rule-mode decision

In rule mode the 30 min needle-delay cap usually decides; the profile mostly changes *how much* groin time is saved.
Region heatmap at RACE 7 / LKW 60: **741 of 2,295 cells favour going direct in both profiles** (1,554 the nearest unit).
The expected-time mode is the one that reacts to the profile (DIDO 60 vs 120 moves the break-even p_lvo).

### Deliberate deviation (re-checked)

"Stay at the nearest unit if going direct would push thrombolysis past 4.5 h while the unit can still lyse" applies in both
modes and both profiles. DTN is 30 min in both profiles, so the band where it triggers
(270 − needle_B < LKW ≤ 270 − needle_A) only shifts by the on-scene time; it stays coherent. In the realistic profile its groin
cost is larger (DIDO 120 + DTG 45 instead of DTG 90), which is the honest trade-off: a still-possible thrombolysis is not
traded away on a score alone. Test: `test_deviation_still_coherent_with_realistic_profile`.

## Accuracy of the matrix (vs live OSRM `/table`, raw car minutes before × 0.85)

| From | To | Matrix | Live OSRM |
|---|---|---|---|
| SHOW-01 (Salzwedel) | GA / WOB / KMD / UKMD | 49.6 / 71.0 / 95.6 / 104.0 | 47.8 / 69.3 / 93.9 / 102.2 |
| SHOW-02 (Harz) | WR / UKMD / BBG | 24.4 / 66.6 / 52.5 | 45.5 / 86.1 / 72.0 (point snaps to a forest track) |
| SHOW-04 (Zeitz) | NMB / BGH / UKH | 36.0 / 54.5 / 56.0 | 36.3 / 52.7 / 54.2 |
| SHOW-06 (Stendal) | SDL / KMD | 8.2 / 51.2 | 7.5 / 48.8 |
| SHOW-07 (Bernburg) | BBG / DE / UKMD | 6.7 / 43.7 / 31.7 | 8.7 / 39.3 / 30.2 |
| SHOW-05 (Jessen) | DE | 75.5 | 73.3 |
| Magdeburg centre | UKH | 66.6 | 64.0 (route) |

Transfers (matrix, raw): WR→UKMD 66.5, GA→KMD 49.0, UKMD→UKH 60.2 min. Absolute times are slightly pessimistic (+2–4 %,
access leg to the grid point); minutes *saved* are more robust because both strategies share the bias.
