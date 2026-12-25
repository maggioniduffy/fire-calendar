"""SA8.4 computations (pure functions). The design is fixed in `plan/08-backlog.md` ("SA8.4 design").

Nothing here fits anything: raw counts are compared with their own past, and the frozen calibrations are only
applied (with `continuity`'s own arrays and scores, so the numbers are comparable with SA2.10).
"""

import numpy as np
import pandas as pd

from firecal.stages.harmonize import continuity as C
from firecal.stages.harmonize.regions import Cube, build_cube, monthly_region_table, restrict_blocks, ym_of
from firecal.stages.harmonize.route import ROUTE_PAIR

SEASON_YEAR = 2026
MONTHS = (7, 8, 9, 10, 11)  # July-November
SEASONS = {"Jul-Oct": (7, 8, 9, 10), "Jul-Nov": MONTHS}
ONI_MONTHS = (7, 8, 9, 10)
ONI_THRESHOLD = 0.5
FIRST_SEASON = 2001  # MODIS starts in 2000-11
SATS = ("terra", "aqua", "snpp", "noaa20", "noaa21")
SCALES = ("viirs_eq", "modis_eq")
CONTROL_COVERAGE = 72.1  # SA2.10 P9, NOAA-20 -> MODIS, block-year, Jan-Apr 2026, per cent


# --------------------------------------------------------------------------- completeness


def month_status(comp: pd.DataFrame) -> dict[tuple[str, int], tuple[str, str | None]]:
    """(satellite, ym) -> (status, processing level) from the completeness table."""
    return {
        (s, int(y)): (st, lv if isinstance(lv, str) else None)
        for s, y, st, lv in comp[["satellite", "ym", "status", "level"]].itertuples(index=False)
    }


def season_month_sets(status: dict, sat: str, year: int, months=MONTHS) -> dict[str, tuple[int, ...]]:
    """Calendar months of `year` for one satellite: complete standard processing (`sp`), complete
    near-real-time (`nrt`, reported apart) and the rest (`excluded`, never compared)."""
    out = {"sp": [], "nrt": [], "excluded": []}
    for m in months:
        st, level = status.get((sat, ym_of(year, m)), (None, None))
        key = "excluded" if st != "complete" else ("nrt" if level == "nrt" else "sp")
        out[key].append(m)
    return {k: tuple(v) for k, v in out.items()}


def past_years(status: dict, sat: str, year: int, months) -> list[int]:
    """Years before `year` in which every month of `months` is complete (and not NRT) for the satellite."""
    years = sorted({ym // 12 for s, ym in status if s == sat and ym // 12 < year})
    out = []
    for y in years:
        flags = [status.get((sat, ym_of(y, m)), (None, None)) for m in months]
        if months and all(st == "complete" and lv != "nrt" for st, lv in flags):
            out.append(y)
    return out


# --------------------------------------------------------------------------- ranks and signs


def rank_low(value: float, past) -> tuple[int, int, int]:
    """(rank from the lowest, number of years tied at it, years compared). Ties share the best rank:
    1 + number of strictly lower values. `ties` and `n` include the value itself."""
    past = np.asarray(past, dtype="float64")
    tol = 1e-9 * max(1.0, abs(value))
    lower = int((past < value - tol).sum())
    equal = int((np.abs(past - value) <= tol).sum())
    return lower + 1, equal + 1, len(past) + 1


def sign_vs_median(value: float, past) -> int | None:
    """-1 below, 0 at, +1 above the median of `past`; None when there is no past year."""
    if len(past) == 0:
        return None
    med = float(np.median(past))
    return int(np.sign(round(value - med, 9)))


def season_total(monthly: pd.Series, year: int, months) -> float:
    """Sum of a `ym`-indexed series over the calendar months of `year`; an absent month is a true zero."""
    return float(monthly.reindex([ym_of(year, m) for m in months], fill_value=0.0).sum())


def compare(monthly: pd.DataFrame, status: dict, sat: str, months, year: int = SEASON_YEAR) -> dict:
    """Satellite `sat` on `months` of `year` against its own past, and the harmonized series (both scales)
    on the same months and the same past years. `monthly` is one area, indexed by `ym`."""
    years = past_years(status, sat, year, months)
    out = {"months": tuple(months), "past_years": years}
    for col in (sat, *SCALES):
        value = season_total(monthly[col], year, months)
        past = [season_total(monthly[col], y, months) for y in years]
        rank, ties, n = rank_low(value, past)
        median = float(np.median(past)) if past else np.nan
        key = "raw" if col == sat else col
        out[key] = {
            "value": value,
            "median": median,
            "ratio": value / median if median > 0 else np.nan,
            "rank": rank,
            "ties": ties,
            "n": n,
            "sign": sign_vs_median(value, past),
        }
    return out


def sensor_verdict(comparisons: dict[str, dict]) -> str:
    """The pre-fixed rule: the low is `seen by every sensor` only if each satellite agrees in sign with the
    harmonized series (both scales, same months and years) and that sign is negative."""
    usable = {s: c for s, c in comparisons.items() if c["months"] and c["past_years"]}
    if not usable:
        return "no comparable month"
    harm = [c[s]["sign"] for c in usable.values() for s in SCALES]
    if all(h >= 0 for h in harm):
        return "no low in the harmonized series"
    disagree = [
        sat
        for sat, c in usable.items()
        if any(c["raw"]["sign"] != c[s]["sign"] or c[s]["sign"] >= 0 for s in SCALES)
    ]
    if disagree:
        return "not by every sensor (" + ", ".join(disagree) + ")"
    missing = [s for s in comparisons if s not in usable]
    return "seen by every sensor" + (f" compared (none for {', '.join(missing)})" if missing else "")


# --------------------------------------------------------------------------- El Nino context


def oni_season(oni: pd.DataFrame, year: int, months=ONI_MONTHS) -> float:
    """Mean ONI of the seasons centred on `months` of `year`; NaN when any of them is missing."""
    dates = pd.to_datetime(oni["date"])
    values = [oni.loc[(dates.dt.year == year) & (dates.dt.month == m), "oni"] for m in months]
    if any(len(v) == 0 or not np.isfinite(v.iloc[0]) for v in values):
        return float("nan")
    return float(np.mean([v.iloc[0] for v in values]))


def el_nino_years(oni: pd.DataFrame, years, months=ONI_MONTHS, threshold=ONI_THRESHOLD) -> dict[int, float]:
    """Years whose July-October ONI (mean of the four values) is at or above `threshold`."""
    means = {y: oni_season(oni, y, months) for y in years}
    return {y: v for y, v in means.items() if np.isfinite(v) and v >= threshold - 1e-9}


# --------------------------------------------------------------------------- frozen calibration test


def cube_with_nrt(grid: pd.DataFrame, status: dict, blocks: np.ndarray) -> Cube:
    """Cube of grid rows of all levels, valid only where completeness says `complete`."""
    exclude: dict[str, list[int]] = {}
    for (sat, ym), (st, _) in status.items():
        if st != "complete":
            exclude.setdefault(sat, []).append(ym)
    return restrict_blocks(build_cube(monthly_region_table(grid), exclude), blocks)


def _score_months(cube: Cube, cal, leg, sel: np.ndarray) -> dict:
    o, p, s, lo, hi, lo_y, hi_y = C._frozen_arrays(cube, cal, leg.pair, leg.src, leg.tgt, sel)
    cell = C.Cell(None, SEASON_YEAR, "frozen", cube.ym[sel], o, p, s, lo, hi, lo_y, hi_y)
    bm, by = C.score([cell], "block-month"), C.score([cell], "block-year")
    return {
        "months": tuple(int(y) % 12 + 1 for y in cube.ym[sel]),
        "obs": bm["obs"],
        "bias": bm["bias"],
        "wape_bm": bm["wape"],
        "wape_by": by["wape"],
        "cov_bm": bm["coverage"],
        "n_bm": bm["n_cov"],
        "cov_by": by["coverage"],
        "n_by": by["n_cov"],
    }


def calibration_test(cube_sp: Cube, cube_nrt: Cube, cal_base, cal_ext, status: dict) -> list[dict]:
    """The frozen pairs applied unchanged to the 2026 months with both sensors complete.

    `cube_sp` is the SA2.10 cube (no NRT row); `cube_nrt` holds the NRT rows too and only feeds the scope of
    the months where a sensor of the leg is near-real time.
    """
    rows = []
    jan, dec = ym_of(SEASON_YEAR, 1), ym_of(SEASON_YEAR, 12)
    for leg, cal in C.frozen_legs(cal_base, cal_ext):
        sats = leg.src + leg.tgt
        sp = cube_sp.select(sats, jan, dec)
        is_nrt = np.array(
            [any(status.get((s, int(y)), (None, None))[1] == "nrt" for s in sats) for y in cube_nrt.ym],
            dtype=bool,
        )
        sp &= np.array(
            [not any(status.get((s, int(y)), (None, None))[1] == "nrt" for s in sats) for y in cube_sp.ym],
            dtype=bool,
        )
        scopes = (
            ("January-April", cube_sp, sp & (cube_sp.month_idx <= 3)),
            ("all months (standard processing)", cube_sp, sp),
            ("July onwards (standard processing)", cube_sp, sp & (cube_sp.month_idx >= 6)),
            ("near-real time, apart", cube_nrt, cube_nrt.select(sats, jan, dec) & is_nrt),
        )
        for scope, cube, sel in scopes:
            if sel.any():
                rows.append(
                    {
                        "leg": leg.label,
                        "route": leg.pair == ROUTE_PAIR,
                        "calibration": leg.cal_version,
                        "scope": scope,
                    }
                    | _score_months(cube, cal, leg, sel)
                )
    return rows


def control_coverage(cube_sp: Cube, cal_base, cal_ext) -> float:
    """SA2.10 P9 recomputed with its own function: published route, block-year coverage on 2026, per cent."""
    p9 = C.frozen_check(cube_sp, cal_base, cal_ext)
    row = p9[p9["leg"].str.startswith("NOAA-20 -> MODIS") & p9["scope"].str.startswith("2026")]
    return float(row["cov_by"].iloc[0]) * 100
