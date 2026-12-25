"""SA8.3: do the 80 % bands of provinces and departments cover the observed count 80 % of the time?

Leave-one-year-out (6-month gap) over 2012-2025, design fixed in `plan/08-backlog.md`. Two methods:

- A: the published band (`calendar.matrix.area_band`): block bounds scaled by the area's share of the block
  estimate and summed over blocks; here in array form.
- B: conformal bounds (`intervals.py`, same bins and additive rule) fitted on the out-of-fold residuals of
  areas of the same kind, from the inner leave-one-year-out of each outer training set.

Nothing here changes what the site shows.
"""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from pydantic import ValidationError

from firecal.paths import interim_dir
from firecal.stages.calendar.area import PolygonArea, _normalize
from firecal.stages.calendar.service import cell_centers_in
from firecal.stages.harmonize.evaluate import GAP_MONTHS, PAIRS, FoldOut, coverage_table, pair_data, run_cv
from firecal.stages.harmonize.intervals import (
    InnerResiduals,
    collect_residuals,
    conformal_from_residuals,
)
from firecal.stages.harmonize.regions import LEGACY_LAST_YM, Cube, block_ids
from firecal.stages.harmonize.scale_factor import Factors, fit_factors, inner_folds
from firecal.stages.harmonize.validation import leave_one_year_out

# Primary direction first: MODIS -> VIIRS-eq is where the site shows bands (2000-2011).
DIRECTIONS = ("modis_to_viirs", "viirs_to_modis")
KINDS = ("province", "department")
PERIODS = ("month", "year")
METHODS = ("A", "B")  # in order of simplicity
CELL_SATS = ("terra", "aqua", "snpp")
# Pooled block coverage published in reports/02/baselines.md; the run is valid only within CONTROL_TOL.
CONTROL_REFERENCE = {
    ("modis_to_viirs", "month"): 0.801,
    ("modis_to_viirs", "year"): 0.807,
    ("viirs_to_modis", "month"): 0.802,
    ("viirs_to_modis", "year"): 0.806,
}
CONTROL_TOL = 0.01
# Pass rule.
POOLED_RANGE = (0.75, 0.90)
MIN_GROUP_COVERAGE = 0.70
MIN_GOOD_YEARS = 11
N_BOOT = 2000
SEED = 20261225
BOOT_LEVEL = 0.95


@dataclass(eq=False)
class Cells:
    """Dense counts per 0.1 degree cell: `data[satellite]` is (months, cells, 2), day/night last."""

    ym: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    block: np.ndarray  # index of the cell's block in the cube's `blocks`
    data: dict[str, np.ndarray]

    def total(self, sats) -> np.ndarray:
        return sum(self.data[s] for s in sats)


@dataclass(eq=False)
class Areas:
    ids: list[str]
    names: list[str]
    kinds: np.ndarray
    member: np.ndarray  # bool (areas, cells)


def _key(lat, lon) -> np.ndarray:
    """Integer key of a 0.1 degree cell centre."""
    la = np.round(np.asarray(lat, dtype="float64") * 100).astype(np.int64)
    lo = np.round(np.asarray(lon, dtype="float64") * 100).astype(np.int64)
    return (la + 9000) * 100_000 + (lo + 18000)


def build_cells(cube: Cube, grid_dir: Path | None = None) -> Cells:
    """Cell counts of the cube's months from the 0.1 degree grid, with the cube's rows: no NRT, <= 2025-12."""
    grid_dir = grid_dir or interim_dir() / "firms" / "grid_0.1"
    parts = []
    for f in sorted(grid_dir.glob("year=*/part-0.parquet")):
        if int(f.parent.name.split("=")[1]) * 12 > LEGACY_LAST_YM:
            continue
        cols = ["acq_date", "satellite", "daynight", "cell_lat", "cell_lon", "count"]
        has_level = "level" in pq.read_schema(f).names
        df = pq.read_table(f, columns=cols + (["level"] if has_level else [])).to_pandas()
        if has_level:
            df = df[df["level"] != "nrt"]
        df = df[df["satellite"].isin(CELL_SATS)]
        dates = pd.to_datetime(df["acq_date"])
        d = pd.DataFrame(
            {
                "ym": (dates.dt.year * 12 + dates.dt.month - 1).to_numpy().astype(np.int64),
                "key": _key(df["cell_lat"], df["cell_lon"]),
                "lat": df["cell_lat"].to_numpy(),
                "lon": df["cell_lon"].to_numpy(),
                "night": (df["daynight"] == "N").to_numpy().astype(np.int8),
                "satellite": df["satellite"].astype(str).to_numpy(),
                "count": df["count"].to_numpy().astype("float64"),
            }
        )
        d = d[d["ym"] <= LEGACY_LAST_YM]
        parts.append(
            d.groupby(["ym", "key", "night", "satellite"], as_index=False).agg(
                lat=("lat", "first"), lon=("lon", "first"), count=("count", "sum")
            )
        )
    d = pd.concat(parts, ignore_index=True)
    d = d[(d["ym"] >= cube.ym[0]) & (d["ym"] <= cube.ym[-1])]
    keys, first, ci = np.unique(d["key"].to_numpy(), return_index=True, return_inverse=True)
    lat, lon = d["lat"].to_numpy()[first], d["lon"].to_numpy()[first]
    blk = block_ids(lat, lon)
    bi = np.searchsorted(cube.blocks, blk)
    if not np.array_equal(cube.blocks[np.clip(bi, 0, len(cube.blocks) - 1)], blk):
        raise ValueError("a grid cell falls outside the blocks of the cube")
    data = {}
    sat = d["satellite"].to_numpy()
    for s in CELL_SATS:
        sel = sat == s
        x = np.zeros((len(cube.ym), len(keys), 2))
        np.add.at(
            x,
            (d["ym"].to_numpy()[sel] - cube.ym[0], ci[sel], d["night"].to_numpy()[sel]),
            d["count"].to_numpy()[sel],
        )
        data[s] = x
        if not np.array_equal(block_sum(x, bi, len(cube.blocks)), cube.data[s]):
            raise ValueError(f"cell counts of {s} do not add up to the block counts of the cube")
    return Cells(cube.ym, lat, lon, bi, data)


def membership(defs, cells: Cells) -> tuple[Areas, list[dict]]:
    """Which cells (with any detection) lie in each area, by cell centre as production does.

    Areas are left out, and listed with the reason, when the area model rejects them or they contain no
    0.1 degree cell centre (the static export skips the same ones).
    """
    keys = _key(cells.lat, cells.lon)
    ids, names, kinds, rows, excluded = [], [], [], [], []
    for a in defs:
        try:
            lat, lon = cell_centers_in(PolygonArea(geojson=a.geojson))
            reason = None if len(lat) else "no 0.1 degree cell centre inside"
        except ValidationError as exc:
            msg = exc.errors()[0]["msg"].removeprefix("Value error, ")
            # Count the centres anyway, so both causes are visible.
            raw = PolygonArea.model_construct(geojson=a.geojson)
            raw._polygons = _normalize(a.geojson)  # as publish.export does for the national box
            lat, lon = cell_centers_in(raw)
            has = "with" if len(lat) else "without any"
            reason = f"rejected by the area model ({msg}), {has} 0.1 degree cell centre inside"
        if reason:
            excluded.append({"id": a.id, "kind": a.kind, "name": a.name, "reason": reason})
            continue
        ids.append(a.id)
        names.append(a.name)
        kinds.append(a.kind)
        rows.append(np.isin(keys, _key(lat, lon)))
    member = np.array(rows, dtype=bool).reshape(len(ids), len(keys))
    return Areas(ids, names, np.array(kinds), member), excluded


def block_sum(x: np.ndarray, cell_block: np.ndarray, n_blocks: int) -> np.ndarray:
    """(months, cells, ...) -> (months, blocks, ...)."""
    out = np.zeros((x.shape[0], n_blocks) + x.shape[2:])
    for b in np.unique(cell_block):
        out[:, b] = x[:, cell_block == b].sum(axis=1)
    return out


def area_block_sum(x: np.ndarray, member: np.ndarray, cell_block: np.ndarray, n_blocks: int) -> np.ndarray:
    """(months, cells, c) -> (months, areas, blocks, c): the part of each block inside each area."""
    out = np.zeros((x.shape[0], member.shape[0], n_blocks, x.shape[2]))
    for b in np.unique(cell_block):
        cols = np.flatnonzero(cell_block == b)
        m = member[:, cols].T.astype("float64")
        for c in range(x.shape[2]):
            out[:, :, b, c] = x[:, cols, c] @ m
    return out


def bounds_a(
    area_block_pred: np.ndarray, block_pred: np.ndarray, lo: np.ndarray, hi: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """The published band: sum_b share_b * [lo_b, hi_b]; arrays (rows, areas, blocks) and (rows, blocks)."""
    den = np.broadcast_to(block_pred[:, None, :], area_block_pred.shape)
    share = np.divide(area_block_pred, den, out=np.zeros(area_block_pred.shape), where=den > 0)
    share = np.clip(share, 0.0, 1.0)
    return np.einsum("tab,tb->ta", share, lo), np.einsum("tab,tb->ta", share, hi)


def area_pred(fac: Factors, s: np.ndarray, month_idx: np.ndarray) -> np.ndarray:
    """Block factor on the area's source counts by day/night: (rows, areas, blocks)."""
    return np.einsum("tbd,tabd->tab", fac.f[month_idx], s)


def area_residuals(
    block_src: np.ndarray,
    block_tgt: np.ndarray,
    dates,
    month_idx: np.ndarray,
    train: np.ndarray,
    k: float,
    s: np.ndarray,
    obs: np.ndarray,
) -> InnerResiduals:
    """Out-of-fold area predictions of the inner leave-one-year-out inside `train`, with the outer `k`.

    `s` is (months, areas, blocks, 2) source counts and `obs` (months, areas) target counts.
    """
    parts = []
    used = np.zeros(len(train), dtype=bool)
    for tr, te in inner_folds(dates, train, GAP_MONTHS):
        fac = fit_factors(block_src, block_tgt, month_idx, tr, k)
        pred = area_pred(fac, s[te], month_idx[te]).sum(axis=-1)
        parts.append((pred, obs[te], s[te].sum(axis=(2, 3))))
        used |= te
    return collect_residuals(parts, used)


def _rows(direction, method, period, kind, idx, year, obs, pred, lo, hi, src) -> pd.DataFrame:
    """Long rows (rows x areas arrays), keeping those with a source count above zero."""
    t, a = np.nonzero(src > 0)
    return pd.DataFrame(
        {
            "direction": direction,
            "method": method,
            "period": period,
            "kind": kind,
            "area": idx[a],
            "year": year,
            "obs": obs[t, a],
            "pred": pred[t, a],
            "lo": lo[t, a],
            "hi": hi[t, a],
        }
    )


def evaluate_direction(
    cube: Cube, cells: Cells, areas: Areas, pair_name: str
) -> tuple[pd.DataFrame, list[FoldOut]]:
    """One row per (method, period, area, test month or year) with a source count, plus the block folds."""
    pair = PAIRS[pair_name]
    folds = [f for f in run_cv(cube, pair_name, "loyo", with_conformal=True) if f.method == "sf"]
    d = pair_data(cube, pair)
    sel = np.searchsorted(cube.ym, d.ym)
    n_blocks = len(cube.blocks)
    s = area_block_sum(cells.total(pair.src)[sel], areas.member, cells.block, n_blocks)
    obs = area_block_sum(cells.total(pair.tgt)[sel], areas.member, cells.block, n_blocks).sum(axis=(2, 3))
    src_tot = s.sum(axis=(2, 3))
    outer = {f.test_year: f for f in leave_one_year_out(d.dates, GAP_MONTHS)}
    out = []
    for f in folds:
        tr, te = outer[f.test_year].train, outer[f.test_year].test
        fac = fit_factors(d.src, d.tgt, d.month_idx, tr, f.k)
        abp = area_pred(fac, s[te], d.month_idx[te])
        pred = abp.sum(axis=-1)
        a_month = bounds_a(abp, f.pred, *f.intervals["conformal"])
        y_lo, y_hi = f.year_intervals["conformal"]
        a_year = bounds_a(abp.sum(axis=0)[None], f.pred.sum(axis=0)[None], y_lo[None], y_hi[None])
        for kind in KINDS:
            idx = np.flatnonzero(areas.kinds == kind)
            if not len(idx):
                continue
            res = area_residuals(d.src, d.tgt, d.dates, d.month_idx, tr, f.k, s[:, idx], obs[:, idx])
            b = conformal_from_residuals(res, pred[:, idx], src_tot[te][:, idx])
            o, p, src = obs[te][:, idx], pred[:, idx], src_tot[te][:, idx]
            oy, py, sy = (x.sum(axis=0)[None] for x in (o, p, src))
            common = (kind, idx, f.test_year)
            for method, month, year in (
                ("A", (a_month[0][:, idx], a_month[1][:, idx]), (a_year[0][:, idx], a_year[1][:, idx])),
                ("B", b.month, (b.year[0][None], b.year[1][None])),
            ):
                out.append(_rows(pair_name, method, "month", *common, o, p, *month, src))
                out.append(_rows(pair_name, method, "year", *common, oy, py, *year, sy))
    return pd.concat(out, ignore_index=True), folds


# --------------------------------------------------------------------------- scores


def covered(rows: pd.DataFrame) -> np.ndarray:
    obs = rows["obs"].to_numpy()
    return (obs >= rows["lo"].to_numpy() - 1e-9) & (obs <= rows["hi"].to_numpy() + 1e-9)


def year_bootstrap(
    cov: np.ndarray, n: np.ndarray, n_boot: int = N_BOOT, seed: int = SEED, level: float = BOOT_LEVEL
) -> tuple[float, float]:
    """Percentile interval of pooled coverage, resampling whole years (covered and total rows per year)."""
    cov, n = np.asarray(cov, dtype="float64"), np.asarray(n, dtype="float64")
    pick = np.random.default_rng(seed).integers(0, len(n), size=(n_boot, len(n)))
    stat = cov[pick].sum(axis=1) / n[pick].sum(axis=1)
    lo, hi = np.quantile(stat, [(1 - level) / 2, (1 + level) / 2])
    return float(lo), float(hi)


def passes(pooled: float, year_coverage, tercile_coverage) -> bool:
    good = int(sum(c >= MIN_GROUP_COVERAGE - 1e-12 for c in year_coverage))
    return bool(
        POOLED_RANGE[0] - 1e-12 <= pooled <= POOLED_RANGE[1] + 1e-12
        and good >= MIN_GOOD_YEARS
        and all(c >= MIN_GROUP_COVERAGE - 1e-12 for c in tercile_coverage)
    )


def adopted(results: dict[str, bool]) -> str | None:
    """The simplest method that passes."""
    return next((m for m in METHODS if results.get(m)), None)


@dataclass(eq=False)
class Scores:
    summary: pd.DataFrame  # one row per (direction, kind, period, method)
    by_year: pd.DataFrame
    by_tercile: pd.DataFrame
    by_area: pd.DataFrame


def _rel_width(g: pd.DataFrame) -> tuple[float, float]:
    """(sum of widths / sum of predictions, mean of width / prediction over rows with prediction > 0)."""
    w = g["hi"] - g["lo"]
    total = g["pred"].sum()
    pos = g["pred"] > 0
    return (
        float(w.sum() / total) if total > 0 else float("nan"),
        float((w[pos] / g.loc[pos, "pred"]).mean()) if pos.any() else float("nan"),
    )


def score(rows: pd.DataFrame) -> Scores:
    """Terciles split the predicted counts of each (direction, kind, period); A and B share predictions."""
    summary, years, terciles, areas = [], [], [], []
    for (direction, kind, period, method), g in rows.groupby(
        ["direction", "kind", "period", "method"], sort=False
    ):
        key = {"direction": direction, "kind": kind, "period": period, "method": method}
        g = g.assign(c=covered(g))
        by_year = g.groupby("year")["c"].agg(["sum", "size", "mean"])
        edges = np.quantile(g["pred"], [1 / 3, 2 / 3])
        t = np.searchsorted(edges, g["pred"].to_numpy(), side="left")
        terc = []
        for i in range(3):
            gt = g[t == i]
            cov = float(gt["c"].mean()) if len(gt) else float("nan")
            terc.append(cov)
            terciles.append(
                key
                | {"tercile": i + 1, "n": len(gt), "coverage": cov}
                | {"pred_min": float(gt["pred"].min()), "pred_max": float(gt["pred"].max())}
            )
        years += [key | {"year": int(y), "n": int(r["size"]), "coverage": r["mean"]}
                  for y, r in by_year.iterrows()]  # fmt: skip
        for a, ga in g.groupby("area"):
            areas.append(key | {"area": int(a), "n": len(ga), "coverage": float(ga["c"].mean())})
        pooled = float(g["c"].mean())
        ci = year_bootstrap(by_year["sum"].to_numpy(), by_year["size"].to_numpy())
        width, mean_width = _rel_width(g)
        summary.append(
            key
            | {
                "n": len(g),
                "areas": int(g["area"].nunique()),
                "years": len(by_year),
                "coverage": pooled,
                "ci_lo": ci[0],
                "ci_hi": ci[1],
                "rel_width": width,
                "mean_rel_width": mean_width,
                "good_years": int((by_year["mean"] >= MIN_GROUP_COVERAGE - 1e-12).sum()),
                "min_tercile": float(np.min(terc)),
                "passes": passes(pooled, by_year["mean"], terc),
            }
        )
    return Scores(*(pd.DataFrame(x) for x in (summary, years, terciles, areas)))


def control_table(measured: dict[tuple[str, str], float]) -> list[dict]:
    out = []
    for (direction, period), ref in CONTROL_REFERENCE.items():
        got = measured.get((direction, period), float("nan"))
        out.append(
            {
                "direction": direction,
                "period": period,
                "reference": ref,
                "measured": got,
                "ok": bool(abs(got - ref) <= CONTROL_TOL + 1e-12),
            }
        )
    return out


@dataclass(eq=False)
class Result:
    control: list[dict]
    control_n: dict[tuple[str, str], int]
    scores: Scores
    areas: Areas
    excluded: list[dict]
    n_cells: int

    @property
    def valid(self) -> bool:
        return all(r["ok"] for r in self.control)


def assemble(cube: Cube, cells: Cells, areas: Areas, excluded: list[dict]) -> Result:
    rows, measured, counts = [], {}, {}
    for direction in DIRECTIONS:
        r, folds = evaluate_direction(cube, cells, areas, direction)
        rows.append(r)
        table = coverage_table(folds)
        for _, t in table[(table["interval"] == "conformal") & (table["test_year"] == "all")].iterrows():
            key = (direction, t["level"].removeprefix("block-"))
            measured[key], counts[key] = float(t["coverage"]), int(t["n"])
    return Result(
        control_table(measured),
        counts,
        score(pd.concat(rows, ignore_index=True)),
        areas,
        excluded,
        len(cells.lat),
    )
