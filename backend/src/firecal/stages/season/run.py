"""SA8.4 orchestration: read the real data (read only), apply the frozen calibrations, collect the results."""

from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from firecal.io import enso as enso_io
from firecal.paths import interim_dir, processed_dir
from firecal.stages.calendar.area import PolygonArea, contains
from firecal.stages.harmonize.continuity import load_inputs
from firecal.stages.harmonize.series import load_frozen, verified_frozen_sha
from firecal.stages.publish import boundaries as bnd
from firecal.stages.publish.areas import build_areas
from firecal.stages.season import core

ARGENTINA = "argentina"
CORDOBA = "p-cordoba"
BASE_VERSION = "sf-2026.11.1"
EXT_VERSION = "sf-2026.11.2"


class ControlError(RuntimeError):
    """The published January-April figure was not reproduced: the run is not valid."""


@dataclass(eq=False)
class Result:
    run_date: date
    areas: dict[str, str]  # id -> name, Argentina first, then Cordoba, then the other provinces
    monthly: dict[str, pd.DataFrame]  # area id -> ym-indexed raw counts and MODIS-eq / VIIRS-eq
    status: dict
    oni: pd.DataFrame
    test: list[dict]
    control: float
    shas: dict[str, str]
    burned: pd.Series  # Argentina, January-October km2 per year
    burned_last_month: str
    flags: pd.DataFrame  # per 2026 month, what the harmonized values are made of
    dropped: float  # detections outside the calibration blocks
    outside_provinces: float  # share of Jul-Nov 2001-2026 VIIRS-eq in cells of no province


def read_grid(grid_dir: Path, years=None) -> pd.DataFrame:
    cols = ["acq_date", "satellite", "daynight", "cell_id", "cell_lat", "cell_lon", "count", "level"]
    parts = []
    for f in sorted(grid_dir.glob("year=*/part-0.parquet")):
        if years is not None and int(f.parent.name.split("=")[1]) not in years:
            continue
        has = set(pq.read_schema(f).names)
        d = pq.read_table(f, columns=[c for c in cols if c in has]).to_pandas()
        if "level" not in d:
            d["level"] = "country-sp"
        parts.append(d)
    return pd.concat(parts, ignore_index=True)


def cell_monthly_raw(grid: pd.DataFrame) -> pd.DataFrame:
    """Grid rows -> one row per (ym, cell) with one raw count column per satellite."""
    dates = pd.to_datetime(grid["acq_date"])
    d = grid.assign(ym=(dates.dt.year * 12 + dates.dt.month - 1).astype("int64"))
    g = d.groupby(["ym", "cell_id", "cell_lat", "cell_lon", "satellite"], as_index=False)["count"].sum()
    w = g.pivot_table(index=["ym", "cell_id", "cell_lat", "cell_lon"], columns="satellite", values="count")
    w = w.reindex(columns=list(core.SATS)).fillna(0.0).reset_index()
    w.columns.name = None
    return w


def read_series(root: Path) -> pd.DataFrame:
    cols = ["year", "month", "cell_id", "cell_lat", "cell_lon", "modis_eq", "viirs_eq", "modis_eq_estimated"]
    cols += ["viirs_source", "provisional", "calibration_version"]
    d = pd.concat(
        [pq.read_table(f, columns=cols).to_pandas() for f in sorted((root / "series").glob("*.parquet"))]
    )
    d["ym"] = d["year"].astype("int64") * 12 + d["month"].astype("int64") - 1
    return d


def area_monthly(raw: pd.DataFrame, series: pd.DataFrame, provinces) -> dict[str, pd.DataFrame]:
    """Area id -> ym-indexed table. Argentina is every cell; a province is the cells with centre inside."""
    cols = [*core.SATS, *core.SCALES]
    cells = pd.concat([raw[["cell_id", "cell_lat", "cell_lon"]], series[["cell_id", "cell_lat", "cell_lon"]]])
    cells = cells.drop_duplicates("cell_id")
    lat, lon = cells["cell_lat"].to_numpy(), cells["cell_lon"].to_numpy()
    index = pd.RangeIndex(int(raw["ym"].min()), int(raw["ym"].max()) + 1, name="ym")

    def table(r: pd.DataFrame, s: pd.DataFrame) -> pd.DataFrame:
        out = (
            r.groupby("ym")[list(core.SATS)].sum().join(s.groupby("ym")[list(core.SCALES)].sum(), how="outer")
        )
        return out.reindex(index=index, columns=cols).fillna(0.0)

    out = {ARGENTINA: table(raw, series)}
    for a in provinces:
        ids = cells["cell_id"].to_numpy()[contains(PolygonArea(geojson=a.geojson), lat, lon)]
        out[a.id] = table(raw[raw["cell_id"].isin(ids)], series[series["cell_id"].isin(ids)])
    return out


def month_flags(series: pd.DataFrame, status: dict) -> pd.DataFrame:
    """Per month of the season year: which national values are estimated or provisional."""
    rows = []
    d = series[series["year"] == core.SEASON_YEAR]
    for m, g in d.groupby("month"):
        ym = core.ym_of(core.SEASON_YEAR, int(m))
        nrt = [s for s in core.SATS if status.get((s, ym), (None, None))[1] == "nrt"]
        bad = [s for s in core.SATS if status.get((s, ym), (None, None))[0] != "complete"]
        rows.append(
            {
                "month": int(m),
                "modis_eq_estimated": bool(g["modis_eq_estimated"].any()),
                "viirs_source": ", ".join(sorted(set(g["viirs_source"].astype(str)) - {"none"})),
                "provisional": bool(g["provisional"].any()),
                "nrt": ", ".join(nrt),
                "incomplete": ", ".join(bad),
            }
        )
    return pd.DataFrame(rows)


def burned_jan_oct(path: Path) -> tuple[pd.Series, str]:
    """MCD64A1 burned km2 in Argentina, January-October of each year (all cells of the file)."""
    d = pd.read_parquet(path, columns=["ym", "burned_km2"])
    last = int(d["ym"].max())
    d = d[d["ym"] % 12 <= 9]
    return d.groupby(d["ym"] // 12)["burned_km2"].sum(), f"{last // 12}-{last % 12 + 1:02d}"


def run_season(data: Path | None = None) -> Result:
    interim = (data / "interim") if data else interim_dir()
    processed = (data / "processed") if data else processed_dir()
    grid_dir = interim / "firms" / "grid_0.1"
    comp = pd.read_parquet(interim / "firms" / "completeness.parquet")
    status = core.month_status(comp)

    shas = {v: verified_frozen_sha(v) for v in (BASE_VERSION, EXT_VERSION)}
    base, ext = load_frozen(BASE_VERSION), load_frozen(EXT_VERSION)
    inputs = load_inputs(base.blocks, grid_dir, interim / "firms" / "completeness.parquet")
    control = core.control_coverage(inputs.cube, base, ext)
    if round(control, 1) != core.CONTROL_COVERAGE:
        raise ControlError(f"January-April coverage is {control:.2f} %, published {core.CONTROL_COVERAGE} %")
    cube_nrt = core.cube_with_nrt(read_grid(grid_dir, {core.SEASON_YEAR}), status, base.blocks)
    test = core.calibration_test(inputs.cube, cube_nrt, base, ext, status)

    root = bnd.boundaries_dir()
    info = bnd.read_manifest(root)
    built = build_areas(root / info["levels"]["ADM1"]["file"], root / info["levels"]["ADM2"]["file"])
    provinces = sorted(
        (a for a in built.areas if a.kind == "province"), key=lambda a: (a.id != CORDOBA, a.name)
    )
    raw = cell_monthly_raw(read_grid(grid_dir))
    series = read_series(processed / "harmonized")
    monthly = area_monthly(raw, series, provinces)
    areas = {ARGENTINA: "Argentina"} | {a.id: a.name for a in provinces}

    nat = monthly[ARGENTINA]["viirs_eq"]
    season = np.isin(nat.index % 12 + 1, core.MONTHS) & (nat.index // 12 >= core.FIRST_SEASON)
    in_prov = sum(monthly[a.id]["viirs_eq"] for a in provinces)
    burned, burned_last = burned_jan_oct(interim / "burned" / "mcd64a1_0.1.parquet")
    return Result(
        run_date=date.today(),
        areas=areas,
        monthly=monthly,
        status=status,
        oni=enso_io.read_enso(interim / "enso" / "oni_monthly.parquet"),
        test=test,
        control=control,
        shas=shas,
        burned=burned,
        burned_last_month=burned_last,
        flags=month_flags(series, status),
        dropped=inputs.dropped_counts,
        outside_provinces=float(1 - in_prov[season].sum() / nat[season].sum()),
    )
