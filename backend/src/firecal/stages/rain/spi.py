"""Standardized Precipitation Index (SA8.5 design). Pure functions over a contiguous monthly series.

Totals over `window` months (all present, else no value); per calendar month a gamma distribution fitted by
maximum likelihood (location 0) to the non-zero 1991-2020 totals, mixed with the probability of a zero total,
mapped to a standard normal and clipped to +-3. Nothing outside 1991-2020 enters the reference.
"""

from dataclasses import dataclass

import numpy as np
from scipy.special import digamma, gammainc, ndtri, polygamma

REF_YEARS = (1991, 2020)
MIN_NONZERO = 20
CLIP = 3.0
ARID_ZERO_SHARE = 0.10
ARID_MEDIAN_MM = 10.0
FEW_NONZERO = "fewer_than_20_nonzero_reference_values"
CONSTANT = "constant_reference"


@dataclass
class SpiResult:
    values: np.ndarray  # one per month, NaN without value
    arid: list[bool]  # per calendar month, January first
    no_spi: list[str | None]  # per calendar month: why it never has a value, or None


def accumulate(mm: np.ndarray, window: int) -> np.ndarray:
    """Total of the `window` months ending at each month; NaN if any of them is missing."""
    mm = np.asarray(mm, dtype=np.float64)
    out = np.full(len(mm), np.nan)
    if len(mm) >= window:
        out[window - 1 :] = np.lib.stride_tricks.sliding_window_view(mm, window).sum(axis=1)
    return out


def fit_gamma(x: np.ndarray) -> tuple[float, float] | None:
    """Maximum likelihood (shape, scale) of positive values; None when they are all equal."""
    mean = x.mean()
    s = np.log(mean) - np.log(x).mean()
    if s <= 1e-12:
        return None
    a = (3 - s + np.sqrt((s - 3) ** 2 + 24 * s)) / (12 * s)  # Thom's approximation as the start
    for _ in range(100):  # Newton on ln(a) - digamma(a) = s
        step = (np.log(a) - digamma(a) - s) / (1 / a - polygamma(1, a))
        a = a - step if a > step else a / 2
        if abs(step) <= 1e-12 * a:
            break
    return float(a), float(mean / a)


def is_arid(ref: np.ndarray) -> bool:
    return bool(len(ref)) and bool(np.mean(ref == 0) > ARID_ZERO_SHARE or np.median(ref) < ARID_MEDIAN_MM)


def spi(mm: np.ndarray, first_index: int, window: int) -> SpiResult:
    """`first_index` is year * 12 + month - 1 of the first value of `mm`."""
    totals = accumulate(mm, window)
    index = first_index + np.arange(len(totals))
    year, month = index // 12, index % 12
    out = np.full(len(totals), np.nan)
    arid: list[bool] = []
    no_spi: list[str | None] = []
    for m in range(12):
        here = (month == m) & np.isfinite(totals)
        ref = totals[here & (year >= REF_YEARS[0]) & (year <= REF_YEARS[1])]
        arid.append(is_arid(ref))
        nonzero = ref[ref > 0]
        if len(nonzero) < MIN_NONZERO:
            no_spi.append(FEW_NONZERO)
            continue
        fit = fit_gamma(nonzero)
        if fit is None:
            no_spi.append(CONSTANT)
            continue
        no_spi.append(None)
        q = 1 - len(nonzero) / len(ref)
        h = q + (1 - q) * gammainc(fit[0], totals[here] / fit[1])
        out[here] = np.clip(ndtri(h), -CLIP, CLIP)
    return SpiResult(out, arid, no_spi)
