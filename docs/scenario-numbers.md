# Scenario numbers for the pitch

All numbers come from the deterministic engine (`backend/app/routing/engine.py`). No LLM is involved.
They are minutes from the decision point. In phase `scene`, t0 = the ambulance leaves the patient.
In phase `dispatch`, t0 = the emergency call, and every time gets +12 min response and +20 min on scene.

- **Routing provider:** `matrix`, the default. It uses `backend/data/travel_matrix.json`, precomputed from the public OSRM server (router.project-osrm.org, car profile, no blue-light speed-up). The grid is 2,295 points at 3 km spacing, clipped to the state boundary, × 21 hospitals, plus a hospital × hospital transfer matrix.
- **Cross-checks:** live `osrm_public` and offline `haversine` (distance × 1.3 ÷ 70 km/h).
- **Time constants:** `backend/data/time_constants.yaml`, `constants_version` = `81a7de8d6449`.
  - DTN 30, DTG direct 60, DTG after transfer 45, DIDO 90, transfer overhead 15, speed factor 1.0. Max accepted extra needle delay 30, RACE LVO threshold 5.
- **Baseline:** "always the nearest stroke unit", which equals strategy A (drip-and-ship).
- **Hospital data:** all `verified=false` (DSG directory 11/2026 + hospital websites). Lüneburg and Braunschweig thrombectomy capability is assumed from their supraregional status and needs confirmation.

Reproduce with `POST /api/routing/decide` and the coordinates below, or use the scenario buttons (`GET /api/region/scenarios`).

## 1. Pitch scenario: Salzwedel (Altmark), RACE 7, last known well 60 min ago, phase `scene`

Incident at 52.850, 11.150. Salzwedel has no stroke unit. The nearest one is **Helios Klinikum Uelzen** (UEL) across the border in Lower Saxony, which has no thrombectomy. The nearest thrombectomy center is **Städtisches Klinikum Lüneburg** (LG).

| | First hospital | Drive | Transfer drive | Needle | Groin | Onset → groin |
|---|---|---|---|---|---|---|
| **Baseline = A: drip-and-ship** | Uelzen (UEL), then Lüneburg (LG) | 54.7 | 39.7 | **84.7** | **244.4** | 304.4 |
| **B: mothership (recommended)** | Lüneburg (LG) | 82.7 | – | **112.7** | **142.7** | 202.7 |
| **Minutes saved by B vs baseline** | | | | −28.1 (lysis later) | **+101.7** | |

**Recommendation:** go direct to Lüneburg. Thrombectomy starts **~102 min earlier** (about 1 h 40 min). Thrombolysis comes 28 min later, inside the accepted 30 min. Onset-to-needle is 113 min, well inside the 4.5 h window.

Engine explanation (verbatim):
1. RACE 7 (>= 5): large-vessel occlusion suspected, thrombectomy may be needed.
2. Nearest stroke unit Helios Klinikum Uelzen is 55 min away: thrombolysis at ~85 min, thrombectomy after transfer to Städtisches Klinikum Lüneburg at ~244 min.
3. Nearest thrombectomy center Städtisches Klinikum Lüneburg is 83 min away: thrombolysis at ~113 min, thrombectomy at ~143 min.
4. Going direct to Städtisches Klinikum Lüneburg saves 102 min to thrombectomy and delays thrombolysis by only 28 min (accepted limit 30 min).
5. Last known well 60 min ago: thrombolysis window open until 210 min from now.

Robustness across providers and phases (groin saved / needle change for the recommendation):

| Provider | Phase | Recommended | A needle / groin | B needle / groin | Groin saved | Needle change |
|---|---|---|---|---|---|---|
| matrix | scene | mothership LG | 84.7 / 244.4 | 112.7 / 142.7 | **101.7** | −28.1 |
| matrix | dispatch | mothership LG | 116.7 / 276.4 | 144.7 / 174.7 | **101.7** | −28.1 |
| osrm_public (live) | scene | mothership LG | 81.9 / 241.6 | 109.9 / 139.9 | 101.6 | −28.1 |
| haversine | scene | mothership LG | 78.6 / 233.4 | 104.2 / 134.2 | 99.3 | −25.6 |

Sensitivity checks:
- **Lüneburg not counted as a thrombectomy center:** the engine sends the patient direct to Braunschweig (BS, 84 min drive). Groin is at 144 min versus 296 min for Uelzen followed by a transfer to Braunschweig. That saves **152 min**, with a needle delay of 29 min.
- **Direct to Magdeburg** (KMD, 90 min drive, staying inside the state): groin at ~150 min, about 94 min earlier than the baseline. The engine does not pick it because Lüneburg is closer, and the needle delay (35 min) is above the 30 min limit.

## 2. Fallback inside Saxony-Anhalt: Harz (Hasselfelde), RACE 7, last known well 60 min ago, phase `scene`

Incident at 51.690, 10.850. The nearest stroke unit is the **Harzklinikum Wernigerode** (HZW), which has no thrombectomy. Its nearest thrombectomy center by road is Braunschweig (BS). The nearest thrombectomy center from the incident is **AMEOS Klinikum Bernburg** (BBG).

| | First hospital | Drive | Transfer drive | Needle | Groin | Onset → groin |
|---|---|---|---|---|---|---|
| **Baseline = A: drip-and-ship** | Wernigerode (HZW), then Braunschweig (BS) | 38.5 | 48.1 | **68.5** | **236.6** | 296.6 |
| **B: mothership (recommended)** | Bernburg (BBG) | 66.9 | – | **96.9** | **126.9** | 186.9 |
| **Minutes saved by B vs baseline** | | | | −28.5 | **+109.7** | |

**Recommendation:** go direct to Bernburg. Thrombectomy starts **~110 min earlier**, and thrombolysis comes 28.5 min later.

| Provider | Phase | Recommended | A needle / groin | B needle / groin | Groin saved | Needle change |
|---|---|---|---|---|---|---|
| matrix | scene | mothership BBG | 68.5 / 236.6 | 96.9 / 126.9 | **109.7** | −28.5 |
| matrix | dispatch | mothership BBG | 100.5 / 268.6 | 128.9 / 158.9 | **109.7** | −28.5 |
| osrm_public (live) | scene | mothership BBG | 61.8 / 229.9 | 89.4 / 119.4 | 110.6 | −27.5 |
| haversine | scene | **drip-and-ship HZW** | 49.0 / 221.8 | 98.9 / 128.9 | 0 | 0 |

Caveat: the Harz result is close to the 30 min needle-delay limit. Straight-line haversine underestimates the mountain drive to Wernigerode (19 min instead of the ~32 min OSRM gives), which makes the needle delay 50 min and flips the decision. Use the road-based matrix for the demo, not haversine. The matrix is ~7 min slower than live OSRM here because forest grid points snap to slow tracks (see "Accuracy" below).

## 3. Other demo scenarios (matrix, phase `scene`)

| Scenario | RACE / LKW | Recommended | A: needle / groin | B: needle / groin | Groin saved | Needle change |
|---|---|---|---|---|---|---|
| Gardelegen (52.53, 11.39) | 6 / 30 | mothership KMD | SDL→KMD 72.6 / 243.1 | KMD 80.6 / 110.6 | **132.5** | −8.0 |
| Stendal, mild (52.60, 11.86) | 3 / 90 | drip-and-ship SDL | SDL 35.0 / 205.5 | KMD 77.2 / 107.2 | 0 | 0 |

The mild Stendal case shows that the tool does not always say "go to the big center". With no suspected LVO, the local stroke unit gives thrombolysis 42 min sooner.

## Region view (heatmap, RACE 7, LKW 60, matrix)

Out of 2,295 grid cells, **679 favour going direct (mothership)** and 1,616 favour the nearest stroke unit. The mothership cells are mainly the Altmark, the Harz and the edges where the nearest stroke unit has no thrombectomy.

## Accuracy of the matrix provider (vs live OSRM route table)

| From | To | Matrix (min) | Live OSRM (min) | Error |
|---|---|---|---|---|
| Magdeburg centre | UK Halle | 66.6 | 64.0 | +4% |
| Salzwedel | Uelzen | 54.7 | 51.9 | +5% |
| Salzwedel | UK Magdeburg | 98.5 | 95.2 | +3% |
| Dessau | Bernburg | 51.5 | 48.5 | +6% |
| Hasselfelde (Harz) | Bernburg | 66.9 | 59.4 | +13% |
| Hasselfelde (Harz) | Wernigerode | 38.5 | 31.8 | +21% |

The transfer matrix gives UK Magdeburg → UK Halle = 60.2 min, which matches the expected ~1 h.

The matrix adds a ~3 min access leg at 40 km/h from the click to each grid point, so it is slightly pessimistic for both strategies equally. The minutes saved (a difference) are therefore much more accurate than the absolute times. Example: Salzwedel gives 101.7 with the matrix and 101.6 with live OSRM.

Drive times are civilian car times without blue lights. Set `ambulance_speed_factor` (e.g. 0.85) in `time_constants.yaml` to model emergency driving.
