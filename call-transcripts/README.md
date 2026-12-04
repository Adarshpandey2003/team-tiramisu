# Synthetic 112 stroke calls · Saxony-Anhalt

Test and demo data for the call desk (speech-to-text → extraction → routing).
**Everything is invented.** No real patients, callers or addresses. Coordinates are town centres.

| File | Calls | Language |
|---|---|---|
| `calls_de.json` | 20 | German, with East German / Saxony-Anhalt colloquial speech |
| `calls_en.json` | 20 | English (students, researchers, tourists, truck drivers, expats) |
| `calls_mixed.json` | 20 | German dispatcher; callers with limited German, switching to English, Denglisch, a child translating |

## Format

Each file is a JSON array. Every item has the same shape as the replay scripts in
`frontend/src/stt/scripts/` (`id`, `title`, `location`, `segments`), so it can be replayed in the call desk, plus
ground-truth labels for evaluating the extractor:

```jsonc
{
  "id": "de-01-stendal-lvo",
  "language": "de",                 // de | en | mixed
  "title": "…",
  "case_type": "lvo",               // lvo | minor_stroke | wake_up | anticoagulated | mimic_* | incomplete_info
  "caller": "Ehefrau",
  "location": { "lat": 52.6066, "lng": 11.8586, "text": "Breite Straße 22, Stendal" },
  "segments": [{ "speaker": "dispatcher" | "caller", "text": "…" }],
  "expected": {
    "stroke_signs": { "face": true, "arm": true, "leg": null, "speech": true, "gaze": false, "vision": null, "neglect": null },
    "last_known_well_minutes_ago": 20,   // null = unknown or wake-up
    "wake_up_stroke": false,
    "onset_witnessed": true,
    "age": 74,
    "anticoagulants": false,
    "stroke_mimic_hints": [],
    "race_estimate": 7,
    "lvo_suspected": true                // race_estimate >= 5
  }
}
```

`calls_mixed.json` items also carry `caller_language_note`.

Label rules: `true` = clearly present, `false` = clearly absent, `null` = never mentioned or never clarified.
`race_estimate` is a rough score from the described symptoms, not a paramedic's exam.

Check the files with `python3 call-transcripts/validate.py`.
