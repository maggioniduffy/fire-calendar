"""SA8.6 orchestration: read the real data (read only), total by year, test each area."""

from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

from firecal.paths import interim_dir, processed_dir
from firecal.stages.publish import boundaries as bnd
from firecal.stages.publish.areas import build_areas
from firecal.stages.season.run import ARGENTINA, area_monthly, cell_monthly_raw, read_grid, read_series
from firecal.stages.trends import core

PRIMARY_YEARS = np.arange(2003, 2023)
CHECK_YEARS = np.arange(2003, 2026)
MODIS = ("terra", "aqua")
FPR_PHIS = (0.0, 0.3, 0.6)
FPR_SIMS = 20000


@dataclass(eq=False)
class AreaResult:
    id: str
    name: str
    totals: pd.Series  # primary series: raw MODIS per year
    primary: core.Trend
    check: core.Trend
    adj_p: float
    verdict: str
    detectable: float  # % per decade at alpha 0.05; NaN without a relative scale
    detectable_strict: float  # at alpha 0.05 / family size


@dataclass(eq=False)
class Result:
    run_date: date
    areas: list[AreaResult]  # Argentina first, then provinces by name
    family: int
    gaps: pd.DataFrame  # MODIS satellite-months of the primary period not complete
    fpr: list[tuple[float, float, float]]  # (phi, rate with correction, rate without)
    calibration: str


def annual(monthly: pd.Series, years) -> pd.Series:
    """Yearly sums of a `ym`-indexed monthly series; every month of every year must be in the index."""
    s = monthly[np.isin(monthly.index // 12, years)]
    by = s.groupby(s.index // 12)
    if by.size().reindex(years, fill_value=0).ne(12).any():
        raise ValueError("a year of the period does not have its 12 months")
    return by.sum().reindex(years)


def modis_gaps(comp: pd.DataFrame, national: pd.DataFrame) -> pd.DataFrame:
    """Terra and Aqua months of the primary period that completeness does not mark complete (or lacks)."""
    rows = []
    for sat in MODIS:
        c = comp[comp["satellite"] == sat].set_index("ym")
        counts = national[sat]
        for y in PRIMARY_YEARS:
            for m in range(12):
                ym = int(y) * 12 + m
                status = c.at[ym, "status"] if ym in c.index else "missing"
                if status == "complete":
                    continue
                same = counts.reindex(PRIMARY_YEARS * 12 + m)
                year_total = sum(annual(national[s], [y]).iloc[0] for s in MODIS)
                rows.append(
                    {
                        "satellite": sat,
                        "month": f"{y}-{m + 1:02d}",
                        "status": status,
                        "days": int(c.at[ym, "days_with_detections"]) if ym in c.index else 0,
                        "ref_days": float(c.at[ym, "ref_median_days"]) if ym in c.index else np.nan,
                        "count": float(counts.loc[ym]),
                        "month_median": float(same.median()),
                        "year_total": float(year_total),
                    }
                )
    return pd.DataFrame(rows)


def analyse_areas(names: dict[str, str], monthly: dict[str, pd.DataFrame]) -> tuple[list[AreaResult], int]:
    rows = []
    for a, name in names.items():
        table = monthly[a]
        totals = annual(table["terra"] + table["aqua"], PRIMARY_YEARS)
        primary = core.analyse(totals.to_numpy(), PRIMARY_YEARS)
        check = core.analyse(annual(table["viirs_eq"], CHECK_YEARS).to_numpy(), CHECK_YEARS)
        rows.append((a, name, totals, primary, check))
    adj = core.benjamini_hochberg([r[3].p for r in rows])
    family = int(np.isfinite(adj).sum())
    out = []
    for (a, name, totals, primary, check), q in zip(rows, adj, strict=True):
        detectable = strict = float("nan")
        if primary.median > 0:
            y = totals.to_numpy()
            resid = y - primary.slope * PRIMARY_YEARS
            rel = (resid - np.median(resid)) / primary.median
            detectable = core.detectable_change(rel, core.ALPHA)
            strict = core.detectable_change(rel, core.ALPHA / family)
        v = core.verdict(float(q), primary.slope, check.slope)
        out.append(AreaResult(a, name, totals, primary, check, float(q), v, detectable, strict))
    return out, family


def run_trends(data: Path | None = None) -> Result:
    interim = (data / "interim") if data else interim_dir()
    processed = (data / "processed") if data else processed_dir()
    comp = pd.read_parquet(interim / "firms" / "completeness.parquet")

    root = bnd.boundaries_dir()
    info = bnd.read_manifest(root)
    built = build_areas(root / info["levels"]["ADM1"]["file"], root / info["levels"]["ADM2"]["file"])
    provinces = sorted((a for a in built.areas if a.kind == "province"), key=lambda a: a.name)
    years = set(CHECK_YEARS.tolist())
    raw = cell_monthly_raw(read_grid(interim / "firms" / "grid_0.1", years))
    series = read_series(processed / "harmonized")
    series = series[series["year"].isin(years)]
    monthly = area_monthly(raw, series, provinces)
    names = {ARGENTINA: "Argentina"} | {a.id: a.name for a in provinces}

    areas, family = analyse_areas(names, monthly)
    fpr = [
        (
            phi,
            core.false_positive_rate(phi, len(PRIMARY_YEARS), FPR_SIMS),
            core.false_positive_rate(phi, len(PRIMARY_YEARS), FPR_SIMS, correct=False),
        )
        for phi in FPR_PHIS
    ]
    return Result(
        run_date=date.today(),
        areas=areas,
        family=family,
        gaps=modis_gaps(comp, monthly[ARGENTINA]),
        fpr=fpr,
        calibration=", ".join(sorted(set(series["calibration_version"].astype(str)))),
    )
