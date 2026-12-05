# Triage extraction eval

`run_eval.py` runs the extraction prompt (`app/llm/prompts/extract_v1.md`) over the 24 synthetic English-language
emergency-call transcripts in `transcripts/` and scores the result field by field. The same command works for
every provider, so one table compares the local model via Ollama (medgemma2:e4b), a fine-tuned model, and the offline mock.

```bash
cd backend
.venv/Scripts/python eval/run_eval.py --provider mock
.venv/Scripts/python eval/run_eval.py --provider ollama              # uses LLM_* from backend/.env (medgemma2:e4b)
.venv/Scripts/python eval/run_eval.py --provider ollama --reasoning-effort low -j 4   # effort A/B
```

Options: `--only 't0*.json'` (subset), `-j N` (parallel requests; latency is still measured per request),
`--json-out file.json` (per-transcript results).

## Data

`transcripts/*.json` = `{id, description, now_iso, transcript, expected}`. All synthetic, in English: invented
callers ("my husband", "Mrs Mueller"), real addresses and town names in Saxony-Anhalt (Burgstrasse 12 in Salzwedel,
Gardelegen, Wernigerode, Dessau, Klötze, Domersleben ...). Mix: clear LVO, minor stroke, wake-up stroke with and
without bedtime, anticoagulated (Marcumar, Pradaxa, Xarelto, Eliquis; aspirin is *not* an anticoagulant), stroke
mimics (hypoglycaemia, seizure, migraine, alcohol, head trauma, syncope), unknown address, rural road (B71),
colloquial clock time (British "half ten" = 10:30), symptoms already resolved, an early partial call.
Time phrases cover "at 2 pm", "7:30", "at 9 o'clock", "half past four", "a quarter of an hour ago", "for about an
hour", "last night at 10", "yesterday at 11 pm", "just now".

## Scoring

- Each key in `expected` is one check; `stroke_signs` expands to one check per listed sign (152 checks in total).
- `last_known_well` is scored **after** the deterministic Python normalisation (`app/triage/lkw.py`): the expected
  ISO UTC time (or null) vs. what the routing would actually use, 2 min tolerance. This tests LLM + parser together.
- `location_text`: every expected word must appear in the extracted address (punctuation ignored, "strasse" and
  "straße" count as the same); null must be null.
- `stroke_mimic_hints`: set equality. A transcript without valid JSON after the one corrective retry fails all checks.

## Results (2026-12-04, English transcripts)

### Ollama (`medgemma2:e4b`, built-in default `reasoning_effort=none`)

<!-- TODO: replace these numbers with the measured Ollama medgemma2:e4b run -->

| Metric | Value |
|---|---|
| JSON valid (after ≤1 retry) | 24/24 (100 %) |
| JSON valid on first try | 24/24 (100 %) |
| Field accuracy (all checks) | 152/152 (100.0 %) |
| Transcripts fully correct | 24/24 (100 %) |
| Latency mean | 2.04 s |
| Latency p95 | 2.25 s |

| Field | Correct | Accuracy |
|---|---|---|
| `location_text` | 24/24 | 100 % |
| `last_known_well` | 24/24 | 100 % |
| `onset_witnessed` | 8/8 | 100 % |
| `wake_up_stroke` | 4/4 | 100 % |
| `stroke_signs.face` | 15/15 | 100 % |
| `stroke_signs.arm` | 17/17 | 100 % |
| `stroke_signs.leg` | 1/1 | 100 % |
| `stroke_signs.speech` | 15/15 | 100 % |
| `stroke_signs.gaze` | 2/2 | 100 % |
| `stroke_signs.vision` | 2/2 | 100 % |
| `stroke_signs.neglect` | 1/1 | 100 % |
| `anticoagulants` | 11/11 | 100 % |
| `age` | 20/20 | 100 % |
| `stroke_mimic_hints` | 8/8 | 100 % |

Run sequentially (`-j 1`) against the local Ollama server (`http://localhost:11434/v1`), JSON mode `json_object`.

### Reasoning effort A/B (Ollama `medgemma2:e4b`)

`medgemma2:e4b` is a thinking model. `reasoning_effort` is sent via `extra_body`; Ollama maps `"none"` to
`think=false`. Same 24 scenarios, `-j 4`:

<!-- TODO: replace these numbers with the measured Ollama medgemma2:e4b run -->

| reasoning_effort | Field accuracy | Fully correct | JSON valid | Latency mean | Latency p95 |
|---|---|---|---|---|---|
| **none (built-in default)** | 152/152 (100 %) | 24/24 | 100 % | **1.9 s** | **2.3 s** |
| low | 150/152 (98.7 %) | 22/24 | 100 % | 13.0 s | 21.7 s |
| server default (field omitted) | 152/152 (100 %) | 24/24 | 100 % | 15.7 s | 41.9 s |

Extraction is "copy what was said", not reasoning: thinking adds 1–3k hidden tokens and 10–40 s for no accuracy
gain, and the default's p95 exceeds the 30 s `LLM_TIMEOUT_S`. So the Ollama provider sends
`reasoning_effort="none"` (`app/llm/factory.py`, no setting needed). If a server rejects the field (400/422) it is dropped once and the call is repeated without it.
(This A/B was measured on the earlier German version of the transcripts and prompt; the `none` setting was
re-measured on the English set above: 2.04 s mean, 100 %.)

### Offline mock (`keyword-extractor-v1`, no LLM)

| Metric | Value |
|---|---|
| JSON valid (after ≤1 retry) | 24/24 (100 %) |
| JSON valid on first try | 24/24 (100 %) |
| Field accuracy (all checks) | 152/152 (100.0 %) |
| Transcripts fully correct | 24/24 (100 %) |
| Latency mean | 0.00 s |
| Latency p95 | 0.00 s |

All 14 fields are at 100 %. The mock is the offline safety net (and the automatic fallback when the configured LLM
is unreachable). Its English keyword rules were written while looking at these transcripts, so this number
overstates how it would do on new calls; it is not a model to compare against, only proof that the demo keeps
working without a network.

## Caveats

- 24 transcripts written by the team; clean, short and unambiguous compared to real calls with speech-to-text
  errors, interruptions and multiple speakers. 100 % here means "no obvious failure", not clinical validity.
- Latency is end-to-end from the backend (network + queueing at the provider) and varies by time of day.
- The live smoke test (`RUN_LIVE=1 .venv/Scripts/python -m pytest -q tests/test_llm_live.py`) checks one call
  plus the health probe against the configured provider.

# Routing evaluation against the CT ground truth

`routing_eval.py` routes all 208 handout cases with the engine (matrix provider, scene decision point) under four
policies (`always_nearest`, `always_hub`, `race_rule`, `expected`) × profiles (`realistic`, `target`) × helicopter
(per case / ground only), then scores them against `data/handouts/ground-truth.json`. Routing never reads the
ground truth (tested in `tests/test_routing_eval.py`). Deterministic, offline, about 1 s.

```bash
cd backend
.venv/Scripts/python eval/routing_eval.py              # writes ../docs/evaluation.md + eval/results/routing_eval.json
.venv/Scripts/python eval/routing_eval.py --no-write   # headline numbers only
```

Results, method, assumptions and the DIDO / cap / helicopter sensitivity: [docs/evaluation.md](../../docs/evaluation.md).

