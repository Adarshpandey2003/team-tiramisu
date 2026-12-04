"""RACE score -> probability of a large vessel occlusion (primer P2). Pure functions.

Method (documented, NOT fitted on ground-truth.csv):

1. The handout states that RACE >= 5 finds an LVO with sensitivity 0.84 and specificity 0.73, and that 25 % of
   suspected strokes are ischemic LVOs (the original validation, Perez de la Ossa et al., Stroke 2014, reported
   0.85 / 0.68). Bayes with these three numbers gives the LVO probability of the two RACE groups:
       p(LVO | RACE >= 5) = sens*prev / (sens*prev + (1-spec)*(1-prev))          = 0.51
       p(LVO | RACE <  5) = (1-sens)*prev / ((1-sens)*prev + spec*(1-prev))      = 0.07
2. A dichotomised test says nothing about individual scores, so we assume the log-odds grow linearly with the
   score (a logistic curve, the usual shape for an ordinal severity scale) and anchor it at the middle of each
   group: RACE 7 (middle of 5..9) gets the >= 5 group probability, RACE 2 (middle of 0..4) the < 5 group
   probability:
       logit p(r) = logit p_hi + (r - 7) * (logit p_hi - logit p_lo) / 5
   With the handout numbers: p(0..9) = 0.03 0.04 0.07 0.11 0.17 0.26 0.38 0.51 0.64 0.75.
3. The curve is strictly increasing in RACE (monotone) for any sens + spec > 1.

The inputs live in data/time_profiles.yaml (lvo_sensitivity / lvo_specificity / lvo_prevalence), so the curve can
be re-derived from other published figures without code changes. If the result of a case depends on this curve,
say so: it is a model assumption, not epidemiology.
"""
from __future__ import annotations

import math

RACE_MAX = 9
_HI_ANCHOR = 7.0      # middle of the RACE >= 5 group (5..9)
_LO_ANCHOR = 2.0      # middle of the RACE < 5 group (0..4)


def _logit(p: float) -> float:
    return math.log(p / (1.0 - p))


def group_probabilities(sensitivity: float, specificity: float, prevalence: float) -> tuple[float, float]:
    """(p(LVO | positive), p(LVO | negative)) for the dichotomised RACE >= threshold test (Bayes)."""
    tp = sensitivity * prevalence
    fp = (1.0 - specificity) * (1.0 - prevalence)
    fn = (1.0 - sensitivity) * prevalence
    tn = specificity * (1.0 - prevalence)
    return tp / (tp + fp), fn / (fn + tn)


def p_lvo(race: int | None, sensitivity: float = 0.84, specificity: float = 0.73,
          prevalence: float = 0.25) -> float | None:
    """Probability of LVO for a RACE score 0..9 (None if the score is unknown). See module docstring."""
    if race is None:
        return None
    r = min(max(float(race), 0.0), float(RACE_MAX))
    p_hi, p_lo = group_probabilities(sensitivity, specificity, prevalence)
    slope = (_logit(p_hi) - _logit(p_lo)) / (_HI_ANCHOR - _LO_ANCHOR)
    z = _logit(p_hi) + (r - _HI_ANCHOR) * slope
    return 1.0 / (1.0 + math.exp(-z))


def p_lvo_table(sensitivity: float = 0.84, specificity: float = 0.73, prevalence: float = 0.25) -> list[float]:
    """p_lvo for RACE 0..9 (for docs / the UI)."""
    return [round(p_lvo(r, sensitivity, specificity, prevalence), 3) for r in range(RACE_MAX + 1)]
