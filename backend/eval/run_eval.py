"""Field-level evaluation of the triage extraction on synthetic English-language emergency-call transcripts.

Usage (from backend/):
    .venv/Scripts/python eval/run_eval.py --provider mock
    .venv/Scripts/python eval/run_eval.py --provider deepseek [--reasoning-effort low|high|none|default] [-j 4]
    .venv/Scripts/python eval/run_eval.py --provider ollama

Prints a markdown table: per-field accuracy, JSON-valid %, first-try-valid %, mean / p95 latency.
Transcripts are synthetic (eval/transcripts/*.json); nothing here touches real patient data.

Scoring
- Every key in `expected` is one check. `stroke_signs` expands into one check per listed sign.
- `last_known_well` is compared AFTER the deterministic Python normalisation (`app.triage.lkw`), i.e. the
  value the routing actually uses: expected ISO UTC (or null) vs. normalised ISO, tolerance 2 minutes.
- `location_text`: null must be null; otherwise every expected word (lower-case, punctuation stripped)
  must appear in the extracted text.
- `stroke_mimic_hints`: set equality.
- A transcript whose output never became valid JSON counts as wrong on all its checks.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import re
import statistics
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.llm.base import LLMError, LLMProvider  # noqa: E402
from app.llm.factory import build_provider  # noqa: E402
from app.triage.extractor import PROMPT_VERSION, build_messages  # noqa: E402
from app.triage.lkw import normalize_lkw  # noqa: E402
from app.triage.schema import TriageExtraction  # noqa: E402

TRANSCRIPTS_DIR = Path(__file__).resolve().parent / "transcripts"
LKW_TOLERANCE = timedelta(minutes=2)
FIELD_ORDER = [
    "location_text", "last_known_well", "onset_witnessed", "wake_up_stroke",
    "stroke_signs.face", "stroke_signs.arm", "stroke_signs.leg", "stroke_signs.speech",
    "stroke_signs.gaze", "stroke_signs.vision", "stroke_signs.neglect",
    "anticoagulants", "age", "stroke_mimic_hints",
]


@dataclass
class CaseResult:
    id: str
    valid: bool
    attempts: int
    latency_ms: int
    checks: dict[str, bool] = field(default_factory=dict)
    error: str | None = None


def load_cases(pattern: str = "*.json") -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(TRANSCRIPTS_DIR.glob(pattern))]


def _words(text: str) -> set[str]:
    return set(re.findall(r"[\wäöüß]+", text.lower().replace("strasse", "straße")))


def _iso(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def compare(key: str, expected: Any, got: TriageExtraction, now_iso: str) -> bool:
    if key == "last_known_well":
        actual = normalize_lkw(got.last_known_well, now_iso)
        if expected is None or actual is None:
            return expected is None and actual is None
        return abs(_iso(actual) - _iso(expected)) <= LKW_TOLERANCE
    if key == "location_text":
        if expected is None or not (got.location_text or "").strip():
            return expected is None and not (got.location_text or "").strip()
        return _words(expected) <= _words(got.location_text)
    if key == "stroke_mimic_hints":
        return set(expected or []) == set(got.stroke_mimic_hints)
    if key.startswith("stroke_signs."):
        return getattr(got.stroke_signs, key.split(".", 1)[1]) == expected
    return getattr(got, key) == expected


def expected_checks(expected: dict) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in expected.items():
        if key == "stroke_signs":
            out.update({f"stroke_signs.{k}": v for k, v in value.items()})
        else:
            out[key] = value
    return out


async def run_case(provider: LLMProvider, case: dict, sem: asyncio.Semaphore) -> CaseResult:
    system, user = build_messages(case["transcript"])
    checks = expected_checks(case["expected"])
    async with sem:
        t0 = time.perf_counter()
        try:
            got = await provider.complete_json(system, user, TriageExtraction)
        except LLMError as e:
            ms = int((time.perf_counter() - t0) * 1000)
            return CaseResult(case["id"], False, 2, ms, {k: False for k in checks}, type(e).__name__)
        ms = int((time.perf_counter() - t0) * 1000)
    attempts = int(getattr(provider, "last_attempts", 1) or 1)
    return CaseResult(case["id"], True, attempts, ms,
                      {k: compare(k, v, got, case["now_iso"]) for k, v in checks.items()})


def p95(values: list[int]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    return float(s[min(len(s) - 1, math.ceil(0.95 * len(s)) - 1)])


def report(provider: LLMProvider, results: list[CaseResult], label: str) -> str:
    n = len(results)
    by_field: dict[str, list[bool]] = {}
    for r in results:
        for k, ok in r.checks.items():
            by_field.setdefault(k, []).append(ok)
    all_checks = [ok for r in results for ok in r.checks.values()]
    lat = [r.latency_ms for r in results]
    valid = sum(r.valid for r in results)
    first_try = sum(r.valid and r.attempts == 1 for r in results)
    exact = sum(r.valid and all(r.checks.values()) for r in results)

    lines = [
        f"### {provider.name} / {provider.model}{label} — prompt `{PROMPT_VERSION}`, {n} transcripts",
        "",
        "| Metric | Value |",
        "|---|---|",
        f"| JSON valid (after ≤1 retry) | {valid}/{n} ({100 * valid / n:.0f} %) |",
        f"| JSON valid on first try | {first_try}/{n} ({100 * first_try / n:.0f} %) |",
        f"| Field accuracy (all checks) | {sum(all_checks)}/{len(all_checks)} ({100 * sum(all_checks) / max(1, len(all_checks)):.1f} %) |",
        f"| Transcripts fully correct | {exact}/{n} ({100 * exact / n:.0f} %) |",
        f"| Latency mean | {statistics.mean(lat) / 1000:.2f} s |",
        f"| Latency p95 | {p95(lat) / 1000:.2f} s |",
        "",
        "| Field | Correct | Accuracy |",
        "|---|---|---|",
    ]
    for k in [f for f in FIELD_ORDER if f in by_field] + sorted(set(by_field) - set(FIELD_ORDER)):
        oks = by_field[k]
        lines.append(f"| `{k}` | {sum(oks)}/{len(oks)} | {100 * sum(oks) / len(oks):.0f} % |")
    misses = [(r.id, [k for k, ok in r.checks.items() if not ok], r.error) for r in results
              if r.error or not all(r.checks.values())]
    if misses:
        lines += ["", "Misses (field names only):", ""]
        lines += [f"- `{cid}`: {', '.join(keys) or '-'}" + (f" ({err})" if err else "") for cid, keys, err in misses]
    return "\n".join(lines)


async def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--provider", choices=["deepseek", "ollama", "vllm", "mock"], default="mock")
    ap.add_argument("--reasoning-effort", choices=["default", "none", "low", "high", "max"], default=None,
                    help="deepseek only: override the built-in reasoning effort ('default' = send no field)")
    ap.add_argument("-j", "--concurrency", type=int, default=1, help="parallel requests (latency is per request)")
    ap.add_argument("--only", default="*.json", help="glob for transcript files, e.g. 't0*.json'")
    ap.add_argument("--json-out", type=Path, help="also write per-transcript results as json")
    args = ap.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # the report contains "≤" / umlauts; Windows consoles default to cp1252

    provider = build_provider(args.provider)
    label = ""
    if args.reasoning_effort is not None and hasattr(provider, "reasoning_effort"):
        provider.reasoning_effort = None if args.reasoning_effort == "default" else args.reasoning_effort
    if getattr(provider, "reasoning_effort", None) is not None or args.reasoning_effort == "default":
        label = f" (reasoning_effort={getattr(provider, 'reasoning_effort', None) or 'default'})"

    cases = load_cases(args.only)
    if not cases:
        print(f"no transcripts matching {args.only} in {TRANSCRIPTS_DIR}", file=sys.stderr)
        return 2
    if args.concurrency > 1 and hasattr(provider, "last_attempts"):
        # last_attempts is per-provider state; run sequentially-safe by giving each task its own provider
        sem = asyncio.Semaphore(args.concurrency)
        providers = [build_provider(args.provider) for _ in cases]
        for p in providers:
            if hasattr(p, "reasoning_effort") and hasattr(provider, "reasoning_effort"):
                p.reasoning_effort = provider.reasoning_effort
        results = await asyncio.gather(*(run_case(p, c, sem) for p, c in zip(providers, cases)))
    else:
        sem = asyncio.Semaphore(1)
        results = [await run_case(provider, c, sem) for c in cases]

    print(report(provider, list(results), label))
    if args.json_out:
        args.json_out.write_text(json.dumps([r.__dict__ for r in results], indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
