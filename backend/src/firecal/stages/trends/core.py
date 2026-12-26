"""SA8.6 trend statistics (pure functions). The design is fixed in `plan/08-backlog.md` ("SA8.6 design").

Choices the design leaves open, fixed here before the first run:
- Mann-Kendall with the usual continuity correction (|S| - 1).
- Variance inflation n/n* of an AR(1) process with the lag-1 autocorrelation r of the ranks of the Theil-Sen
  residuals, 1 + 2 sum_k (1 - k/n) r^k (Yue & Wang 2004 form; reference unverified), only when r > 0.
- Bootstrap: moving blocks of the Theil-Sen residuals added back to the fitted line; percentile interval.
- Power: residuals drawn with replacement around a linear change centred on the median; 80 % power.
- The verdict is `inconclusive` only when the primary series passes and the check sign differs.
"""

from dataclasses import dataclass

import numpy as np
from scipy.special import erfc

ALPHA = 0.05
BLOCK = 3
DRAWS = 2000
SEED = 20261225
POWER = 0.8
POWER_SIMS = 2000
POWER_STEP = 1  # per cent of the median per decade
POWER_MAX = 200


@dataclass(frozen=True)
class MK:
    s: int
    var: float  # tie-corrected, before inflation
    r1: float
    inflation: float
    p: float  # two-sided; NaN when the series is constant


@dataclass(frozen=True)
class Trend:
    median: float
    slope: float  # hot spots per year
    slope_pct: float  # % of the median per decade; NaN when the median is 0
    lo_pct: float
    hi_pct: float
    r1: float
    inflation: float
    p: float


def _slopes(y: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Theil-Sen slope of each row of `y`."""
    i, j = np.triu_indices(len(t), 1)
    return np.median((y[:, j] - y[:, i]) / (t[j] - t[i]), axis=1)


def theil_sen(y, t) -> float:
    return float(_slopes(np.atleast_2d(np.asarray(y, "float64")), np.asarray(t, "float64"))[0])


def _mk_rows(y: np.ndarray, correct: bool = True):
    """(S, var, r1, inflation, p) of each row of `y`, taken as equally spaced years."""
    n = y.shape[1]
    t = np.arange(n, dtype="float64")
    i, j = np.triu_indices(n, 1)
    s = np.sign(y[:, j] - y[:, i]).sum(axis=1)
    ties = (y[:, :, None] == y[:, None, :]).sum(axis=2)  # size of the tie group of each value
    var = (n * (n - 1) * (2 * n + 5) - ((ties - 1) * (2 * ties + 5)).sum(axis=1)) / 18.0

    resid = np.round(y - _slopes(y, t)[:, None] * t, 9)
    less = (resid[:, None, :] < resid[:, :, None]).sum(axis=2)
    equal = (resid[:, None, :] == resid[:, :, None]).sum(axis=2)
    ranks = less + (equal + 1) / 2
    d = ranks - ranks.mean(axis=1, keepdims=True)
    den = (d * d).sum(axis=1)
    r1 = np.divide((d[:, 1:] * d[:, :-1]).sum(axis=1), den, out=np.zeros_like(den), where=den > 0)

    k = np.arange(1, n)
    pos = np.clip(r1, 0, None)
    inflation = 1 + 2 * ((1 - k / n) * pos[:, None] ** k).sum(axis=1)
    if not correct:
        inflation = np.ones_like(inflation)
    z = np.divide(
        np.clip(np.abs(s) - 1, 0, None),
        np.sqrt(var * inflation),
        out=np.full_like(var, np.nan),
        where=var > 0,
    )
    return s, var, r1, inflation, erfc(z / np.sqrt(2))


def mann_kendall(y, correct: bool = True) -> MK:
    s, var, r1, infl, p = _mk_rows(np.atleast_2d(np.asarray(y, "float64")), correct)
    return MK(int(s[0]), float(var[0]), float(r1[0]), float(infl[0]), float(p[0]))


def block_indices(n: int, block: int, draws: int, rng: np.random.Generator) -> np.ndarray:
    """(draws, n) indices of a moving-block bootstrap (overlapping blocks, last one cut to fit)."""
    starts = rng.integers(0, n - block + 1, size=(draws, -(-n // block)))
    return (starts[:, :, None] + np.arange(block)).reshape(draws, -1)[:, :n]


def bootstrap_interval(y, t, draws: int = DRAWS, block: int = BLOCK, seed: int = SEED) -> tuple[float, float]:
    """95 % interval of the Theil-Sen slope (hot spots per year)."""
    y, t = np.asarray(y, "float64"), np.asarray(t, "float64")
    fit = theil_sen(y, t) * t
    resid = y - fit  # the intercept cancels when a residual is added back to the fitted line
    idx = block_indices(len(y), block, draws, np.random.default_rng(seed))
    lo, hi = np.percentile(_slopes(fit + resid[idx], t), [2.5, 97.5])
    return float(lo), float(hi)


def per_decade_pct(slope: float, median: float) -> float:
    return 1000.0 * slope / median if median > 0 else float("nan")


def analyse(y, t) -> Trend:
    y, t = np.asarray(y, "float64"), np.asarray(t, "float64")
    median = float(np.median(y))
    slope = theil_sen(y, t)
    lo, hi = bootstrap_interval(y, t)
    mk = mann_kendall(y)
    return Trend(
        median,
        slope,
        per_decade_pct(slope, median),
        per_decade_pct(lo, median),
        per_decade_pct(hi, median),
        mk.r1,
        mk.inflation,
        mk.p,
    )


def benjamini_hochberg(p) -> np.ndarray:
    """Adjusted p-values; NaN entries (undefined tests) stay NaN and are outside the family."""
    p = np.asarray(p, "float64")
    out = np.full_like(p, np.nan)
    ok = np.flatnonzero(np.isfinite(p))
    order = ok[np.argsort(p[ok], kind="stable")]
    scaled = p[order] * len(ok) / np.arange(1, len(ok) + 1)
    out[order] = np.minimum(np.minimum.accumulate(scaled[::-1])[::-1], 1.0)
    return out


def verdict(adj_p: float, primary_slope: float, check_slope: float) -> str:
    if not np.isfinite(adj_p):
        return "test undefined"
    if adj_p > ALPHA + 1e-12:
        return "no trend detected"
    sign = np.sign(primary_slope)
    if sign == 0 or np.sign(check_slope) != sign:
        return "inconclusive"
    return "increase" if sign > 0 else "decrease"


def ar1_noise(phi: float, n: int, sims: int, rng: np.random.Generator) -> np.ndarray:
    """(sims, n) stationary Gaussian AR(1) series with unit innovation variance."""
    e = rng.standard_normal((sims, n))
    e[:, 0] /= np.sqrt(1 - phi**2)
    for k in range(1, n):
        e[:, k] += phi * e[:, k - 1]
    return e


def false_positive_rate(
    phi: float, n: int, sims: int = 20000, correct: bool = True, seed: int = SEED
) -> float:
    """Share of trend-free series with raw p <= 0.05."""
    y = ar1_noise(phi, n, sims, np.random.default_rng(seed))
    p = np.concatenate([_mk_rows(part, correct)[4] for part in np.array_split(y, max(1, sims // 2000))])
    return float((p <= ALPHA).mean())


def detectable_change(rel_resid, alpha: float, sims: int = POWER_SIMS, seed: int = SEED) -> float:
    """Smallest linear change (% of the median per decade) the test detects in 80 % of series with the same
    length and spread; `rel_resid` are the detrended residuals divided by the median. inf above 200."""
    r = np.asarray(rel_resid, "float64")
    n = len(r)
    noise = r[np.random.default_rng(seed).integers(0, n, size=(sims, n))]
    t = np.arange(n) - (n - 1) / 2

    def power(pct: int) -> float:
        return float((_mk_rows(1 + pct / 1000 * t + noise)[4] <= alpha).mean())

    lo, hi = 0, POWER_MAX + POWER_STEP  # bisection on the grid; hi means "not reached"
    while hi - lo > POWER_STEP:
        mid = (lo + hi) // 2
        if power(mid) >= POWER:
            hi = mid
        else:
            lo = mid
    return float("inf") if hi > POWER_MAX else float(hi)
