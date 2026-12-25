"""The national 0.1 degree monthly rainfall table (`data/interim/rain`).

One parquet per month (`months/YYYY-MM.parquet`, column `mm`: float32 over the data-domain grid, row-major,
row 0 the southernmost, NaN without data) plus `index.json` with the grid and the source file record of every
month. It replaces the raw rasters: once a month is in the table they are not needed, so the directory can be
cached and extended month by month.
"""

import json
import os
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from firecal import paths
from firecal.io import chirps
from firecal.stages.calendar.area import ARG_BBOX

CELL_DEG = 0.1
LAT0, LAT1, LON0, LON1 = ARG_BBOX
NROWS = round((LAT1 - LAT0) / CELL_DEG)
NCOLS = round((LON1 - LON0) / CELL_DEG)
GRID = {"res": CELL_DEG, "lat0": LAT0, "lon0": LON0, "nrows": NROWS, "ncols": NCOLS}
INDEX = "index.json"

YM = tuple[int, int]


def default_dir() -> Path:
    return paths.interim_dir() / "rain"


def month_key(ym: YM) -> str:
    return f"{ym[0]:04d}-{ym[1]:02d}"


def cell_index(lat: np.ndarray, lon: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Row and column of the cells with these centres."""
    i = np.round((np.asarray(lat) - LAT0) / CELL_DEG - 0.5).astype(np.int64)
    j = np.round((np.asarray(lon) - LON0) / CELL_DEG - 0.5).astype(np.int64)
    return i, j


def to_cells(r: chirps.Raster) -> np.ndarray:
    """Each cell is the mean of the valid pixels whose centre falls in it; NaN when it has none."""
    nr, nc = r.values.shape
    i = np.floor((r.north - (np.arange(nr) + 0.5) * r.res - LAT0) / CELL_DEG).astype(np.int64)
    j = np.floor((r.west + (np.arange(nc) + 0.5) * r.res - LON0) / CELL_DEG).astype(np.int64)
    rows, cols = np.flatnonzero((i >= 0) & (i < NROWS)), np.flatnonzero((j >= 0) & (j < NCOLS))
    v = r.values[np.ix_(rows, cols)].astype(np.float64)
    idx = i[rows][:, None] * NCOLS + j[cols][None, :]
    ok = np.isfinite(v)
    total = np.bincount(idx[ok], weights=v[ok], minlength=NROWS * NCOLS)
    n = np.bincount(idx[ok], minlength=NROWS * NCOLS)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(n > 0, total / n, np.nan).astype(np.float32)


def month_path(root: Path, ym: YM) -> Path:
    return root / "months" / f"{month_key(ym)}.parquet"


def write_month(root: Path, ym: YM, cells: np.ndarray) -> None:
    p = month_path(root, ym)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    pq.write_table(pa.table({"mm": pa.array(cells, pa.float32())}), tmp, compression="zstd")
    os.replace(tmp, p)


def read_index(root: Path) -> dict[YM, dict]:
    """Source record of every month in the table; empty when there is no table (or it is on another grid)."""
    p = root / INDEX
    if not p.exists():
        return {}
    data = json.loads(p.read_text())
    if data["grid"] != GRID:
        return {}
    return {(int(k[:4]), int(k[5:])): v for k, v in data["months"].items()}


def write_index(root: Path, months: dict[YM, dict]) -> None:
    root.mkdir(parents=True, exist_ok=True)
    tmp = root / (INDEX + ".tmp")
    data = {
        "grid": GRID,
        "source": chirps.SOURCE,
        "license": chirps.LICENSE,
        "months": {month_key(ym): months[ym] for ym in sorted(months)},
    }
    tmp.write_text(json.dumps(data, indent=1))
    os.replace(tmp, root / INDEX)


def build(raw: Path, out: Path, workers: int = 4, log: Callable[[str], None] | None = None) -> dict[str, int]:
    """Add to the table the months of the raw manifest that are new or changed."""
    files = chirps.load_manifest(raw)["files"]
    months = {ym: rec for ym, rec in read_index(out).items() if month_path(out, ym).exists()}
    todo, kept = [], 0
    for name, rec in sorted(files.items()):
        year, month = name.removesuffix(".tif").split(".")[-2:]
        ym = (int(year), int(month))
        if ym in months and months[ym]["sha256"] == rec["sha256"]:
            kept += 1
        elif (raw / name).exists():
            todo.append((ym, raw / name, rec))

    def one(item) -> tuple[YM, dict]:
        ym, path, rec = item
        if chirps.sha256_file(path) != rec["sha256"]:
            raise ValueError(f"{path.name}: sha256 differs from the manifest; run `firecal rain download`")
        write_month(out, ym, to_cells(chirps.read_raster(path)))
        return ym, rec

    with ThreadPoolExecutor(max(1, workers)) as ex:
        for n, (ym, rec) in enumerate(ex.map(one, todo), 1):
            months[ym] = rec
            if log and n % 100 == 0:
                log(f"  {n} of {len(todo)} months")
    write_index(out, months)
    return {"built": len(todo), "kept": kept}


@dataclass
class RainTable:
    start: YM
    values: np.ndarray  # (months, cells), contiguous months from `start`; NaN without data

    @property
    def first_index(self) -> int:
        return self.start[0] * 12 + self.start[1] - 1

    @property
    def end(self) -> YM:
        k = self.first_index + len(self.values) - 1
        return k // 12, k % 12 + 1


def load(root: Path | None = None) -> RainTable:
    """The whole table in memory; a month absent between the first and the last one is all NaN."""
    root = root or default_dir()
    months = read_index(root)
    if not months:
        raise FileNotFoundError(f"rain table not built in {root}")
    first, last = min(months), max(months)
    span = chirps.months_between(first, last)
    values = np.full((len(span), NROWS * NCOLS), np.nan, dtype=np.float32)
    for k, ym in enumerate(span):
        if ym in months:
            values[k] = pq.read_table(month_path(root, ym))["mm"].to_numpy()
    return RainTable(first, values)
