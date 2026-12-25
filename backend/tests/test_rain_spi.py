"""SPI against values derived independently (scipy.stats.gamma with loc fixed at 0, hand-made mixtures)."""

import numpy as np
import pytest
from scipy.stats import gamma, norm

from firecal.stages.rain import spi

FIRST = 1991 * 12  # month index of 1991-01
N_YEARS = 33  # 1991-2023


def series(seed: int = 0) -> np.ndarray:
    return np.random.default_rng(seed).gamma(2.0, 30.0, size=N_YEARS * 12)


def june(values: np.ndarray, year: int) -> int:
    return (year - 1991) * 12 + 5


def scipy_spi(ref: np.ndarray, x: float) -> float:
    nz = ref[ref > 0]
    a, _, scale = gamma.fit(nz, floc=0)
    q = (len(ref) - len(nz)) / len(ref)
    return float(np.clip(norm.ppf(q + (1 - q) * gamma.cdf(x, a, loc=0, scale=scale)), -3, 3))


def totals_of(mm: np.ndarray, k: int) -> np.ndarray:
    return np.array([mm[i - k + 1 : i + 1].sum() if i >= k - 1 else np.nan for i in range(len(mm))])


@pytest.mark.parametrize("window", [3, 6])
def test_matches_scipy_gamma_with_loc_fixed_at_zero(window):
    mm = series()
    res = spi.spi(mm, FIRST, window)
    tot = totals_of(mm, window)
    for year in (1995, 2020, 2022, 2023):
        for month in (1, 6, 12):
            i = (year - 1991) * 12 + month - 1
            ref = np.array([tot[(y - 1991) * 12 + month - 1] for y in range(1991, 2021)])
            ref = ref[np.isfinite(ref)]
            assert res.values[i] == pytest.approx(scipy_spi(ref, tot[i]), abs=1e-4)


def test_accumulate_needs_every_month_of_the_window():
    mm = np.array([1.0, 2.0, np.nan, 4.0, 5.0, 6.0, 7.0])
    out = spi.accumulate(mm, 3)
    np.testing.assert_allclose(out, [np.nan, np.nan, np.nan, np.nan, np.nan, 15.0, 18.0])


def test_missing_month_gives_no_value_and_leaves_the_reference():
    mm = series()
    hole = june(mm, 2000)
    mm[hole] = np.nan
    res = spi.spi(mm, FIRST, 3)
    assert np.isnan(res.values[hole : hole + 3]).all()
    assert np.isfinite(res.values[hole + 3])
    tot = totals_of(mm, 3)
    ref = tot[[june(mm, y) for y in range(1991, 2021) if y != 2000]]
    assert res.values[june(mm, 2022)] == pytest.approx(scipy_spi(ref, tot[june(mm, 2022)]), abs=1e-4)


def month_case(ref_june: list[float], target: float) -> spi.SpiResult:
    """Window 1 isolates the calendar month: June 1991-2020 is `ref_june`, June 2021 is `target`."""
    mm = series()
    for k, y in enumerate(range(1991, 2021)):
        mm[june(mm, y)] = ref_june[k]
    mm[june(mm, 2021)] = target
    return spi.spi(mm, FIRST, 1)


def test_zero_rain_mixture_by_hand():
    ref = [0.0] * 5 + [float(v) for v in range(20, 70, 2)]
    res = month_case(ref, 0.0)
    # G(0) = 0, so H(0) = q = 5/30
    assert res.values[june(None, 2021)] == pytest.approx(norm.ppf(5 / 30), abs=1e-9)
    res = month_case(ref, 40.0)
    assert res.values[june(None, 2021)] == pytest.approx(scipy_spi(np.array(ref), 40.0), abs=1e-4)


def test_values_are_clipped_to_three():
    ref = [float(v) for v in range(40, 70)]
    assert month_case(ref, 5000.0).values[june(None, 2021)] == 3.0
    assert month_case(ref, 0.001).values[june(None, 2021)] == -3.0
    assert month_case(ref, 0.0).values[june(None, 2021)] == -3.0  # q = 0: probability 0


@pytest.mark.parametrize("nonzero", [19, 20])
def test_fewer_than_twenty_non_zero_reference_values(nonzero):
    ref = [0.0] * (30 - nonzero) + [float(v) for v in range(30, 30 + nonzero)]
    res = month_case(ref, 40.0)
    value = res.values[june(None, 2021)]
    if nonzero < 20:
        assert np.isnan(value)
        assert res.no_spi[5] == spi.FEW_NONZERO
    else:
        assert np.isfinite(value)
        assert res.no_spi[5] is None
    assert res.no_spi[0] is None


def test_constant_reference_has_no_spi():
    res = month_case([25.0] * 30, 10.0)
    assert np.isnan(res.values[june(None, 2021)])
    assert res.no_spi[5] == spi.CONSTANT


def test_2021_onwards_never_enters_the_reference():
    a, b = series(), series()
    b[june(None, 2021) :] = 10_000.0
    ra, rb = spi.spi(a, FIRST, 3), spi.spi(b, FIRST, 3)
    np.testing.assert_array_equal(ra.values[: june(None, 2021)], rb.values[: june(None, 2021)])
    assert ra.arid == rb.arid
    # a value of 2023 equal in both is scored the same
    b[-1] = a[-1]
    b[-3:] = a[-3:]
    assert spi.spi(b, FIRST, 3).values[-1] == ra.values[-1]


@pytest.mark.parametrize(
    "ref,arid",
    [
        ([0.0] * 4 + [50.0 + i for i in range(26)], True),  # 4/30 zeros > 10 %
        ([0.0] * 3 + [50.0 + i for i in range(27)], False),  # exactly 10 %
        ([9.0] * 16 + [50.0 + i for i in range(14)], True),  # median 9 mm
        ([10.0] * 16 + [50.0 + i for i in range(14)], False),  # median 10 mm
    ],
)
def test_arid_flag(ref, arid):
    assert month_case(ref, 20.0).arid[5] is arid
