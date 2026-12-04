# Questions for the mentor (Dr. Jens Neumann, Neurology, UKMD)

Ordered by impact on the pitch numbers. Every value we assumed is configurable
(`backend/data/hospitals.json`, `backend/data/time_constants.yaml`), so a 1-line answer is enough to fix it.

## 0. Materials promised in the challenge PDF (slide 5)
The PDF says the organisers provide these. We started from public sources instead — can we get them now?
- [ ] **Synthetic case scenarios** (format? location, severity, onset time?)
- [ ] **Primer on stroke logistics and time targets** (to replace our assumed time constants)
- [ ] **List of regional stroke units and thrombectomy centers with their capabilities**
- [ ] Is the existing **RACE demo app / hospital view** (race-hcs-demo.vercel.app) something we should integrate with, or only reproduce? We kept its alert fields (`patientId, score, targetClinic, lat, lng`).

## 1. Hospital list (biggest effect on results). All entries are `verified: false`
Please confirm **stroke unit** and **24/7 thrombectomy** for each:

| ID | Hospital | We assumed |
|---|---|---|
| UKMD | Universitätsklinikum Magdeburg | SU + thrombectomy |
| KMD | Klinikum Magdeburg | SU + thrombectomy |
| BGH | BG Klinikum Bergmannstrost Halle | SU + thrombectomy |
| MMH | Krankenhaus Martha-Maria Halle-Dölau | SU + thrombectomy |
| UKH | Universitätsklinikum Halle | SU + thrombectomy |
| BBG | AMEOS Klinikum Bernburg | SU + **thrombectomy** ❓ (the Harz scenario routes here) |
| DES | Städtisches Klinikum Dessau | SU + **thrombectomy** ❓ |
| HZW | Harzklinikum Wernigerode | SU only (certificate still valid in 2026?) |
| NMB | SRH Klinikum Naumburg | SU only (certificate still valid?) |
| SDL | Johanniter-Krankenhaus Stendal | SU only (is the SU running?) |
| UEL | Helios Klinikum Uelzen (NI) | SU only |
| LG | Städtisches Klinikum Lüneburg (NI) | SU + **thrombectomy** ❓ (Salzwedel scenario routes here, not Magdeburg) |
| BS | Städtisches Klinikum Braunschweig (NI) | SU + thrombectomy |
| WOB | Klinikum Wolfsburg (NI) | SU only |
| UKL / SGL | Uniklinik Leipzig / St. Georg Leipzig (SN) | SU + thrombectomy |
| UKJ / GER | Uniklinik Jena / SRH Gera (TH) | SU + thrombectomy |
| NDH | Südharz Klinikum Nordhausen (TH) | SU only |
| POT / NRP | Potsdam / Neuruppin (BB) | Potsdam SU + thrombectomy, Neuruppin SU only |

- [ ] **Missing hospitals?** Any stroke unit or tele-stroke hospital in Saxony-Anhalt we left out (e.g. Halberstadt, Quedlinburg, Merseburg, Sangerhausen, Wittenberg, Burg, Schönebeck, Salzwedel, Gardelegen)?
- [ ] Are **cross-border transports** (to Uelzen, Lüneburg, Braunschweig, Leipzig) realistic in practice, or do crews stay inside Saxony-Anhalt?
- [ ] **Real transfer partnerships.** Which thrombectomy center does each stroke unit actually transfer to? We assume the *nearest by road* (e.g. Wernigerode → Braunschweig, Uelzen → Lüneburg). Is there a tele-stroke network that fixes these routes?
- [ ] Is thrombectomy really **24/7** at every center, or only on weekdays/daytime at some? Do we need opening hours?

## 2. Time constants (`time_constants.yaml`)
| Constant | We assumed | Ask |
|---|---|---|
| Response time (alarm → patient) | 12 min | Typical value in rural Saxony-Anhalt? |
| Time on scene | 20 min | Realistic for a suspected stroke? |
| Door-to-needle (DTN) | 30 min | Regional median? |
| Door-to-groin, direct admission | 60 min | Regional median? |
| Door-to-groin, transfer patient (already imaged) | 45 min | Realistic? |
| Door-in-door-out (DIDO) at the first hospital | 90 min | **Large driver of the 100+ min savings**: real regional value? |
| Transfer overhead (ordering + loading 2nd transport) | 15 min | Realistic? |
| Ambulance speed vs car (OSRM car times) | ×1.0 | With blue lights: ×0.8–0.9? |
| Max extra thrombolysis delay accepted to go direct | 30 min | **Clinical threshold?** |
| Thrombolysis window | 4.5 h from last known well | OK? (wake-up / imaging-based exceptions?) |
| Thrombectomy window | 6 h standard, up to 24 h with advanced imaging | OK? |
| Secondary transport by **helicopter** (Christoph 36 Magdeburg?) | not modelled | Should we model it? |

## 3. Decision rule (deterministic, `backend/app/routing/engine.py`)
- [ ] **RACE ≥ 5 = suspected LVO.** Is RACE the score the ambulances actually use, and is the cut-off 5? (The demo shows "RACE-Cutoff ≥ 5".)
- [ ] Rule: RACE < 5 → nearest stroke unit; RACE ≥ 5 → thrombectomy center **if** it saves time to groin **and** delays thrombolysis by ≤ 30 min, **or** thrombolysis isn't possible. Does that match how you would decide?
- [ ] **Our deviation:** if going direct would push thrombolysis past 4.5 h while the nearest stroke unit could still lyse in time, we stay with the nearest stroke unit. Correct?
- [ ] **At the dispatch call (no RACE yet)** we recommend the nearest stroke unit and say "RACE pending". Should strong FAST signs from the call (face + arm + speech + gaze) already suggest a thrombectomy center?
- [ ] **Anticoagulants:** we treat "on anticoagulants" as "no thrombolysis" (→ prefer direct thrombectomy). Too simple (DOAC last intake, reversal agents)?
- [ ] **Wake-up / unknown onset:** how should routing treat them?
- [ ] **Stroke mimics** (hypoglycaemia, seizure, migraine): only a warning in the UI. Should they change routing?
- [ ] Is **"always the nearest stroke unit"** the right *baseline* to compare against (current practice / rule of thumb)?

## 4. The pitch scenario
- [ ] **Salzwedel (Altmark), RACE 7** — is it a realistic, convincing scenario? Our numbers (car times, assumed constants): direct to Lüneburg = **~102 min earlier to thrombectomy**, thrombolysis 28 min later. Fallback: Harz (Hasselfelde) → **~110 min** earlier.
- [ ] Should the pitch use **Magdeburg** (as originally planned) rather than Lüneburg?
- [ ] Do you know of published regional drive-time or treatment-time data we may cite?

## 5. Privacy / GDPR (slide 4)
- [ ] Our path: the alert is **sealed (libsodium sealed box) for the receiving hospital's key** → only that hospital decrypts in its browser; the relay stores ciphertext only; **DELETE erases** relay rows and digest salts. Does this answer "only the receiving hospital can read it and it can be erased"?
- [ ] **Erasure vs. documentation duty:** patient records must be kept (e.g. 10 years). Which data should be erasable (the *transport alert*) vs. what moves into the hospital record?
- [ ] **Key management in reality:** who issues and holds the hospital keys? Is there an existing PKI (e.g. Telematikinfrastruktur / KIM)?
- [ ] **Minimised payload:** RACE, LVO flag, last-known-well, anticoagulants, age band, ETA, strategy, unit. **No** name, address or exact position. Is anything missing that the hospital really needs? Is anything there it shouldn't get?
- [ ] **Hedera stretch goal:** which events should be anchored? We do alarm, routing, pre-alert, arrival, needle and groin as salted SHA-256 digests (simulated ledger). How does your stroke-registry digests-only design salt and link events?
- [ ] Is it OK that **dev** uses cloud services with synthetic data only: DeepSeek (LLM), browser cloud speech, Photon/Nominatim geocoding? Production would use a local Gemma model, local Whisper and a self-hosted geocoder.

## 6. Language and workflow
- [ ] Real calls are in **German**. We switched the demo to English for now. Should the demo run in German?
- [ ] Does the **Leitstelle** (dispatch centre) already decide the destination, or only the paramedics on scene? Who would use the tool first?
- [ ] Which **follow-up questions** should the call taker ask first (our order: location → onset/last known well → FAST signs → anticoagulants → age)?

## 7. Judging
- [ ] What matters most to the jury: clinical accuracy, privacy design, the live demo, or the minutes saved?
- [ ] Pitch length and format? Live demo allowed?
