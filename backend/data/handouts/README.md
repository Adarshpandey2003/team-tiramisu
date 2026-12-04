# Time Is Brain · challenge handouts

Medtech & More Hackathon · STIMULATE Magdeburg · 3–5 December 2026
Mentor on site: Dr. Jens Neumann (Neurology)

| File | What it is |
|---|---|
| `primer.html` | Short primer on stroke logistics and time targets. Open it in a browser. Read it first. |
| `centers.csv` / `.json` | 14 hospitals with stroke care: Saxony-Anhalt plus Helmstedt and Wolfsburg |
| `scenarios.csv` / `.json` | 208 synthetic emergency cases: what the ambulance crew knows on scene |
| `ground-truth.csv` / `.json` | What the CT later shows for each case. Keep it out of your routing logic and use it only to score it. |
| `time-targets.json` | Process times and treatment windows from the primer, ready for code |

All cases are synthetic. No real patient data is involved.

## centers

| Field | Meaning |
|---|---|
| `code` | Short code, used in `scenarios.nearest_center` / `nearest_hub` |
| `lat`, `lng` | Hospital location (WGS84) |
| `su_level` | `supra-regional` or `regional` (DSG certificate), or `not on DSG list` |
| `thrombolysis` | IV clot-dissolving drug available. True for every stroke unit. |
| `thrombectomy` | Catheter clot retrieval on site. True for six hospitals: the five supra-regional units (Magdeburg ×2, Halle ×3) and Dessau. Assume 24/7. |
| `comprehensive_certificate` | Additional DSG certificate. It does **not** mean thrombectomy. |
| `monitoring_beds` | Stroke unit monitoring beds according to the certificate. Not live occupancy. |
| `certificate_valid_until` | As published on 2026-10-03. Two dates have passed since then, and a renewal may be pending. Ignore this field for routing. |
| `dsg_certified` | `false` for the network hospitals that are not on the DSG list (Stendal, Haldensleben, Gardelegen, Dessau, Helmstedt). We treat them as thrombolysis-capable stroke units; Dessau also does thrombectomy. |

Sources: Deutsche Schlaganfall-Gesellschaft stroke unit list (non-commercial use only) and OpenStreetMap
(© OpenStreetMap contributors, ODbL). Capabilities are simplified for the hackathon. Ask the mentor
if something looks wrong; do not use the list for real routing.

## scenarios

One row per case. `SHOW-01` … `SHOW-08` are hand-written dilemmas with a `story`. Start with
those. `SYN-001` … `SYN-200` are drawn from the distributions below.

| Field | Meaning |
|---|---|
| `lat`, `lng` | Incident location in Saxony-Anhalt |
| `nearest_town`, `km_to_town_centre` | Orientation only |
| `call_time` | Local time of the emergency call (a December day) |
| `daylight`, `weather`, `helicopter_available` | Helicopter only in daylight and without fog or snow, and not always free |
| `onset_known` | `false` = wake-up or unwitnessed stroke |
| `onset_to_call_min` | Symptom onset → call. Empty when onset is unknown. |
| `last_known_well_to_call_min` | Use this for treatment windows when the onset is unknown |
| `ambulance_response_min` | Call → ambulance on scene |
| `race_facial` … `race_agnosia` | RACE items: facial 0–2, arm 0–2, leg 0–2, gaze 0–1, aphasia 0–2 (right-sided weakness) or agnosia 0–2 (left-sided weakness) |
| `race_score` | 0–9. A score of 5 or more suggests a large vessel occlusion (LVO). |
| `weak_side` | `left` / `right` |
| `nearest_center`, `nearest_center_km` | Nearest hospital from the list, straight line |
| `nearest_hub`, `nearest_hub_km` | Nearest thrombectomy center, straight line. Use real road times in your model. |

There is deliberately no age, sex or name in the data. Routing does not need them, and that is
part of the privacy-by-design point.

## ground-truth

| Field | Meaning |
|---|---|
| `final_diagnosis` | `ischemic_lvo`, `ischemic_non_lvo`, `hemorrhage`, `tia`, `mimic` |
| `lvo` | Large vessel occlusion. Thrombectomy helps. |
| `occlusion_site` | `M1`, `ICA`, `M2`, `basilar` (LVO only) |
| `mimic_type` | What it really was (mimics only) |
| `thrombolysis_contraindicated` | For example blood thinners. Thrombolysis is not possible. |
| `thrombectomy_candidate` | Equals `lvo` here |

## How the synthetic cases are made

`make-handouts.mjs`, fixed seed `20261204`, so the cases are reproducible.

- **Diagnoses among suspected strokes:** ischemic LVO 25%, ischemic non-LVO 35%, hemorrhage 12%, TIA 10%, stroke mimic 18%.
- **RACE score:** drawn from a severity level per diagnosis. On the 200 random cases a RACE score of 5 or more finds an LVO with a sensitivity of 0.84 and a specificity of 0.73. The original validation (Pérez de la Ossa et al., Stroke 2014) reported 0.85 and 0.68.
- **Locations:** scattered around 45 towns, weighted by population^0.6 so that rural cases stay visible.
- **Times:** onset to call is log-normal with a median of 60 minutes; for 15% of cases the onset is unknown. Ambulance response is 8 minutes plus about 1 minute per km from the town centre.

These are plausible figures for a model, not epidemiology. If your result depends on one of these
numbers, say so in your pitch.
