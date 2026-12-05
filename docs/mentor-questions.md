# Questions for the mentor (Dr. Jens Neumann, Neurology, UKMD)

Status 2026-12-04. Questions are ordered by their effect on the pitch numbers. Every assumed value can be configured in
`backend/data/hospitals.json` or `backend/data/time_profiles.yaml`, so a one-line answer is enough to change it. After a change,
re-run [evaluation.md](evaluation.md) (`backend/eval/routing_eval.py`).

## Answered by the official handout (`backend/data/handouts/`)

- [x] ~~Synthetic case scenarios~~: 208 cases (`SHOW-01..08` + `SYN-001..200`) with CT ground truth. Ground truth is used for
  scoring only.
- [x] ~~Primer on stroke logistics and time targets~~: `primer.txt` and `time-targets.json`, which became the two profiles
  `target` and `realistic`.
- [x] ~~List of stroke units and thrombectomy centers~~: 14 centers. Thrombectomy at UKH, BGH, MMH, UKMD, KMD and Dessau
  (**not** Bernburg), assumed 24/7. Old ids `HZW`/`DES` are now `WR`/`DE`.
- [x] ~~Thrombectomy 24/7 at every hub?~~: yes, the handout says to assume 24/7.
- [x] ~~Missing hospitals in Saxony-Anhalt?~~: the handout list is authoritative for the challenge.
- [x] ~~Response time, on-scene time, DTN, DTG, DIDO~~: taken from the handout ranges (target and realistic profile).
  The open question about the real regional DIDO is below.
- [x] ~~Ambulance speed vs car~~: handout says 10–20 % faster than the routing estimate. We use × 0.85.
- [x] ~~Windows~~: lysis 4.5 h; thrombectomy 6 h standard, up to 24 h for selected patients (late window flagged:
  advanced imaging).
- [x] ~~Helicopter modelling?~~: yes. Handout: 220 km/h, 10 min dispatch/liftoff, 5 min landing to door, availability per case.
- [x] ~~RACE ≥ 5 as the LVO cut-off~~: yes (handout `race_lvo_threshold`).
- [x] ~~Is "always nearest stroke unit" the right baseline?~~: the primer frames drip-and-ship vs mothership exactly that way.
  Evaluation baseline = `always_nearest`.
- [x] ~~Age in the pre-alert?~~: the handout data has no age, sex or name ("part of the privacy-by-design point"). `age_band` is
  now always null.
- [x] ~~Cross-border transports (Lüneburg, Braunschweig, Leipzig ...)~~: not in the handout. Kept as an optional extension
  (`INCLUDE_EXTENSION_HOSPITALS=false` by default, unverified).
- [x] ~~Wake-up / unknown onset~~: handout gives `last_known_well_to_call_min`. Windows use it and the case is flagged.
- [x] ~~Stroke mimics: should they change routing?~~: they cannot be detected on scene in the data. The evaluation counts their
  bypasses as a cost (rule: 5 of 56 mimic/TIA, see SHOW-07).

## Still open: decision rule (biggest effect on the result)

1. **Default mode: `rule` or `expected`?** On the 208 cases (realistic profile):
   - `rule` cuts the median LVO onset-to-groin from 299.5 to 266.3 min. Lysable non-LVO patients lose 1.0 min on average, and
     5 mimics/TIAs are bypassed.
   - `expected` reaches 256.1 min for 2.8 min mean lysis delay and 9 bypasses.
   - The two disagree on SHOW-02 (Harz) and on SHOW-01 without the helicopter.

   Which would you defend clinically?
2. **Our 30 min cap on extra thrombolysis delay** to go direct is a team choice. With a 45 min cap the mean LVO saving rises from
   36.2 to 43.6 min, for 1.5 min mean lysis delay, and SHOW-01 (ground) and SHOW-02 switch to direct. Is 30 the right number, or
   should the cap depend on the time already elapsed?
3. **Which policy do you prefer overall?**
   - always nearest unit;
   - always hub: fastest groin, but 27 of 56 mimics/TIAs and every patient go to a hub, 208 of 208;
   - rule;
   - expected.

   Is hub capacity a real concern? The rule sends 150 of 208 patients to a hub first; nearest-unit routing sends 109.
4. **p_lvo curve:** we derived p_lvo from the handout's sens/spec and 25 % prevalence, logistic in RACE: RACE 5 → 0.26,
   7 → 0.51, 9 → 0.75. Acceptable, or is there a published RACE → LVO table we should use?
5. **Our deviation:** in both modes, if going direct would push thrombolysis past 4.5 h while the nearest unit could still lyse,
   we stay at the nearest unit. Correct?
6. **Anticoagulants:** on scene this is unknown in the handout, so we assume lysis is possible. When the crew does know, we treat
   it as "no lysis" and prefer thrombectomy. Too simple (DOAC last intake, reversal agents)?
7. **No RACE yet (at the dispatch call):** we recommend the nearest unit and say "RACE pending". Should strong FAST signs from the
   call already suggest a hub?
8. **Hemorrhage:** the handout notes that a bleed benefits from neurosurgery. Do all six hubs have neurosurgery on site? We assume
   yes. Should a suspected bleed change routing?

## Still open: time constants for the region

9. **Realistic DIDO in Saxony-Anhalt.** This is our largest lever. The mean LVO saving of the rule is 13.6 / 24.9 / 36.2 min at a
   DIDO of 60 / 90 / 120. The handout gives a target of 60 and a real-world median "often > 120". What do units like Wernigerode,
   Gardelegen or Stendal actually achieve?
10. **Real transfer partnerships.** We assume each unit transfers to the hub that is fastest by road (e.g. Wernigerode → UKMD,
    Gardelegen → KMD). Are there fixed tele-stroke routes?
11. **Door-to-groin for announced transfers:** we use 30 (target) / 45 (realistic). Realistic?

## Still open: helicopter

12. **Bases and real availability.** We model the helicopter as available per case (daylight, no fog/snow, free) and assume its
    10 min liftoff also covers reaching the scene. Should we model the bases explicitly (Christoph 36 Magdeburg, Halle ...)?
13. **Threshold:** we fly only if it saves ≥ 10 min over the road (team choice; the result moves little between 0 and 20 min).
    Is there a dispatch rule we should copy?

## Still open: privacy / GDPR

14. **Erasure vs documentation duty:** patient records must be kept (e.g. 10 years). We erase only the *transport alert*: case,
    ciphertext and digest salts. Is it right that whatever the hospital needs moves into its own record before erasure?
15. **Key management in reality:** who issues and holds hospital keys? Is there an existing PKI (Telematikinfrastruktur / KIM)
    we should use instead of our own X25519 keys?
16. **Minimised payload:** RACE, LVO flag, last-known-well, anticoagulants, ETA, strategy, unit. No name, address, position or
    age. Does the hospital need anything else?
17. **Hedera stretch goal:** which events should be anchored? We do alarm, routing, pre-alert, arrival, needle and groin as
    salted SHA-256 digests on a simulated ledger.
18. Is it OK that **development** uses cloud services with synthetic data only (browser speech, Photon/Nominatim geocoding),
    with a local LLM, local Whisper and a self-hosted geocoder in production?

## Still open: workflow and judging

19. Does the **dispatch centre** decide the destination, or do the paramedics on scene? Who would use the tool first?
20. Should the demo run in **German**? Real calls are in German; the demo is in English.
21. What matters most to the jury: clinical accuracy, privacy design, the live demo, or the minutes saved?
