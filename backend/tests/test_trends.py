"""SA8.6 trend statistics (pure functions, no data, no network)."""

import numpy as np
import pytest
from scipy import stats

from firecal.stages.trends import core

T = np.arange(2003, 2023, dtype="float64")


def test_theil_sen_matches_scipy():
    rng = np.random.default_rng(1)
    y = rng.poisson(200, size=len(T)).astype("float64")
    expected = stats.theilslopes(y, T).slope
    assert core.theil_sen(y, T) == pytest.approx(expected)


def test_mann_kendall_with_ties_by_hand():
    # pairs of [1, 2, 2, 3]: five increasing, one tie -> S = 5
    # var = (4*3*13 - 2*1*9) / 18 = 138 / 18
    y = np.array([1.0, 2.0, 2.0, 3.0])
    res = core.mann_kendall(y)
    assert res.s == 5
    assert res.var == pytest.approx(138 / 18)


def test_mann_kendall_agrees_with_kendalltau():
    y = np.array([5, 3, 3, 8, 9, 9, 9, 12, 7, 15], dtype="float64")
    res = core.mann_kendall(y)
    n0 = len(y) * (len(y) - 1) / 2
    ties = 1 + 3  # one pair of 3s, three 9s
    tau = stats.kendalltau(np.arange(len(y)), y, method="asymptotic")
    assert res.s == pytest.approx(tau.statistic * np.sqrt(n0 * (n0 - ties)))
    # scipy applies no continuity correction: same variance, so the same p once the correction is off
    assert 2 * stats.norm.sf(abs(res.s) / np.sqrt(res.var)) == pytest.approx(tau.pvalue)
    z = (abs(res.s) - 1) / np.sqrt(res.var * res.inflation)
    assert res.p == pytest.approx(2 * stats.norm.sf(z))


def test_constant_series_has_no_test():
    res = core.mann_kendall(np.zeros(20))
    assert np.isnan(res.p)
    assert core.theil_sen(np.zeros(20), T) == 0


def test_inflation_only_for_positive_lag_one():
    alternating = np.array([0, 10, 1, 11, 2, 12, 3, 13, 4, 14, 5, 15], dtype="float64")
    res = core.mann_kendall(alternating)
    assert res.r1 < 0 and res.inflation == 1
    slow = np.array([1, 2, 3, 4, 5, 6, 6, 5, 4, 3, 2, 1], dtype="float64")
    res = core.mann_kendall(slow)
    assert res.r1 > 0 and res.inflation > 1
    n, r = len(slow), res.r1
    assert res.inflation == pytest.approx(1 + 2 * sum((1 - k / n) * r**k for k in range(1, n)))


def test_benjamini_hochberg_by_hand():
    # m = 4 (the nan is outside the family): raw * m / rank = .04, .08, .0533, .5 -> running minimum
    p = np.array([0.04, 0.01, np.nan, 0.04, 0.5])
    adj = core.benjamini_hochberg(p)
    assert adj[[0, 1, 3, 4]] == pytest.approx([0.16 / 3, 0.04, 0.16 / 3, 0.5])
    assert np.isnan(adj[2])


def test_bootstrap_is_reproducible_and_brackets_a_clear_slope():
    rng = np.random.default_rng(3)
    y = 100 + 5 * (T - T[0]) + rng.normal(0, 3, len(T))
    a = core.bootstrap_interval(y, T)
    assert a == core.bootstrap_interval(y, T)
    assert a[0] < 5 < a[1]


def test_block_indices_are_runs_of_three():
    idx = core.block_indices(20, 3, 50, np.random.default_rng(0))
    assert idx.shape == (50, 20)
    assert idx.min() >= 0 and idx.max() <= 19
    for k in range(0, 18, 3):
        assert (np.diff(idx[:, k : k + 3], axis=1) == 1).all()


def test_relative_slope_needs_a_positive_median():
    assert core.per_decade_pct(2.0, 100.0) == pytest.approx(20.0)
    assert np.isnan(core.per_decade_pct(2.0, 0.0))
    res = core.analyse(np.r_[np.zeros(15), 1, 0, 2, 1, 3], T)
    assert res.median == 0 and np.isnan(res.slope_pct) and np.isfinite(res.p)
    assert np.isnan(res.lo_pct) and np.isnan(res.hi_pct)


@pytest.mark.parametrize(
    ("adj", "primary", "check", "expected"),
    [
        (0.01, 2.0, 1.0, "increase"),
        (0.05, -2.0, -1.0, "decrease"),
        (0.01, 2.0, -1.0, "inconclusive"),
        (0.01, -2.0, 0.0, "inconclusive"),
        (0.2, 2.0, 1.0, "no trend detected"),
        (0.2, 2.0, -1.0, "no trend detected"),
        (np.nan, 0.0, 1.0, "test undefined"),
    ],
)
def test_verdict(adj, primary, check, expected):
    assert core.verdict(adj, primary, check) == expected


def test_false_positive_rate_white_noise():
    rate = core.false_positive_rate(0.0, n=20, sims=20000)
    assert 0.03 < rate < 0.06


def test_false_positive_rate_ar1_is_reduced_by_the_correction():
    corrected = core.false_positive_rate(0.5, n=20, sims=20000)
    plain = core.false_positive_rate(0.5, n=20, sims=20000, correct=False)
    assert 0.03 < corrected < plain


def test_detectable_change():
    rng = np.random.default_rng(5)
    quiet = core.detectable_change(rng.normal(0, 0.05, 20), alpha=0.05)
    noisy = core.detectable_change(rng.normal(0, 0.5, 20), alpha=0.05)
    assert 0 < quiet < noisy
    assert quiet <= core.detectable_change(rng.normal(0, 0.5, 20), alpha=0.002)
    assert np.isinf(core.detectable_change(rng.normal(0, 50, 20), alpha=0.05))
