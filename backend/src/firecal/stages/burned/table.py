"""The committed national burned-area table (`backend/reference/burned`).

`mcd64a1_0.1.parquet` is a byte copy of `data/interim/burned/mcd64a1_0.1.parquet` (columns `cell_id`, `ym` =
year * 12 + month - 1, `burned_px`, `burned_km2`, `unmapped_px`), plus the months appended later. Rows are
sparse: an absent cell of a month in the table is a true zero; a month absent from the table has no data.
`land_0.1.parquet` holds the land pixels (every `Burn Date` value but water) of each cell, counted from one
month, and `provenance.json` records sources, period and hashes.
"""

import json
import os
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

from firecal import paths
from firecal.io import burned_area as ba

TABLE = "mcd64a1_0.1.parquet"
LAND = "land_0.1.parquet"
PROVENANCE = "provenance.json"
RES = 0.1
# NASA ESDIS data use guidance, read 2026-12-25 (docs/research/data-sources.md).
LICENSE = "CC0 (NASA ESDIS data without a use restriction); cite the dataset and acknowledge NASA"
CITATION = (
    "Giglio, Justice, Boschetti and Roy, MODIS/Terra+Aqua Burned Area Monthly L3 Global 500m SIN Grid V061, "
    "NASA LP DAAC, https://doi.org/10.5067/MODIS/MCD64A1.061"
)
LAND_SCHEMA = pa.schema([("cell_id", pa.int64()), ("land_px", pa.int32())])


class AppendError(RuntimeError):
    """A new month cannot be appended as it is (incomplete tiles, other boundaries, empty month)."""


def default_dir() -> Path:
    return paths.REPO_ROOT / "backend" / "reference" / "burned"


def month_label(ym: int) -> str:
    return f"{ym // 12:04d}-{ym % 12 + 1:02d}"


@dataclass
class BurnedTable:
    cell_id: np.ndarray  # per row
    ym: np.ndarray
    burned_km2: np.ndarray
    unmapped_px: np.ndarray
    months: np.ndarray  # sorted ym present in the table
    land_cell: np.ndarray  # sorted cell ids with land
    land_px: np.ndarray

    @property
    def start(self) -> int:
        return int(self.months[0])

    @property
    def end(self) -> int:
        return int(self.months[-1])


def from_frames(rows: pd.DataFrame, land: pd.DataFrame) -> BurnedTable:
    land = land.sort_values("cell_id")
    return BurnedTable(
        rows["cell_id"].to_numpy(np.int64),
        rows["ym"].to_numpy(np.int64),
        rows["burned_km2"].to_numpy(np.float64),
        rows["unmapped_px"].to_numpy(np.int64),
        np.unique(rows["ym"].to_numpy(np.int64)),
        land["cell_id"].to_numpy(np.int64),
        land["land_px"].to_numpy(np.int64),
    )


def load(root: Path | None = None) -> BurnedTable:
    root = root or default_dir()
    rows = pq.read_table(root / TABLE).to_pandas()
    if rows.empty:
        raise FileNotFoundError(f"empty burned-area table in {root}")
    return from_frames(rows, pq.read_table(root / LAND).to_pandas())


def read_provenance(root: Path) -> dict:
    return json.loads((root / PROVENANCE).read_text(encoding="utf-8"))


def _write_json(path: Path, data: dict) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _file_record(path: Path) -> dict:
    return {
        "bytes": path.stat().st_size,
        "rows": pq.read_metadata(path).num_rows,
        "sha256": ba.sha256_file(path),
    }


def _files_by_month(raw: Path) -> dict[int, list[Path]]:
    """Downloaded granules of the raw manifest, by ym."""
    out: dict[int, list[Path]] = {}
    for rec in ba.load_manifest(raw)["granules"].values():
        if rec.get("file") and "sha256" in rec:
            out.setdefault(rec["ym"], []).append(raw / rec["file"])
    return out


def _tile_key(path: Path) -> str:
    _, _, _, h, v = ba.parse_title(path.name)
    return f"h{h:02d}v{v:02d}"


def count_land(files: Sequence[Path], geom, workers: int = 2) -> pd.DataFrame:
    """Land pixels per cell of one month of granules (one per tile), clipped like the burned pixels."""
    with ThreadPoolExecutor(max(1, workers)) as ex:
        parts = list(ex.map(lambda p: ba.land_tile(p, geom, RES), files))
    out = pd.concat(parts, ignore_index=True)
    out = out.groupby("cell_id", sort=True, as_index=False)["land_px"].sum()
    return out.astype({"cell_id": "int64", "land_px": "int32"})


def make_reference(
    source: Path, raw: Path, geom, geom_sha: str, out: Path, land_month: int | None = None, workers: int = 2
) -> dict:
    """Write the reference directory from the gridded table and the raw granules; returns the provenance."""
    meta = {k.decode(): v.decode() for k, v in (pq.read_schema(source).metadata or {}).items()}
    if geom_sha not in meta.get("clip", ""):
        raise AppendError("the table was clipped with other boundaries than the ones given")
    rows = pq.read_table(source).to_pandas()
    months = np.unique(rows["ym"].to_numpy())
    land_month = int(months[-1]) if land_month is None else land_month
    files = _files_by_month(raw).get(land_month, [])
    if not files:
        raise AppendError(f"no raw granules for the land month {month_label(land_month)}")
    out.mkdir(parents=True, exist_ok=True)
    tmp = out / (TABLE + ".tmp")
    tmp.write_bytes(source.read_bytes())
    os.replace(tmp, out / TABLE)
    land = count_land(sorted(files), geom, workers)
    pq.write_table(
        pa.Table.from_pandas(land, schema=LAND_SCHEMA, preserve_index=False),
        out / LAND,
        compression="zstd",
    )
    provenance = {
        "product": f"{ba.SHORT_NAME}.{ba.VERSION}",
        "doi": ba.DOI,
        "layer": ba.BURN_LAYER,
        "source_url": ba.INFO_URL,
        "license": LICENSE,
        "citation": CITATION,
        "grid_deg": RES,
        "pixel_area_km2": round(ba.PIXEL_AREA_KM2, 6),
        "boundaries_sha256": geom_sha,
        "tiles": sorted(_tile_key(p) for p in files),
        "land_month": month_label(land_month),
        "period": {"start": month_label(int(months[0])), "end": month_label(int(months[-1]))},
        "months": len(months),
        "copied_from": {
            "path": "data/interim/burned/mcd64a1_0.1.parquet",
            "sha256": ba.sha256_file(source),
            "gridded": meta.get("generated"),
        },
        "appended": [],
        "files": {TABLE: _file_record(out / TABLE), LAND: _file_record(out / LAND)},
        "generated": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    _write_json(out / PROVENANCE, provenance)
    return provenance


def append_months(
    root: Path,
    raw: Path,
    geom,
    geom_sha: str,
    end: int,
    workers: int = 2,
    log: Callable[[str], None] | None = None,
) -> list[int]:
    """Grid and append the months after the table from the granules already in `raw`, up to `end`.

    Stops at the first month without all the tiles (not published or not downloaded yet), so the table never
    gets a hole or a partial month. Returns the appended ym.
    """
    provenance = read_provenance(root)
    if geom_sha != provenance["boundaries_sha256"]:
        raise AppendError("the boundaries differ from the ones of the table")
    table = pq.read_table(root / TABLE)
    last = int(table["ym"].to_numpy().max())
    by_month = _files_by_month(raw)
    parts, done = [], []
    for ym in range(last + 1, end + 1):
        files = {_tile_key(p): p for p in by_month.get(ym, []) if p.exists()}
        missing = sorted(set(provenance["tiles"]) - set(files))
        if missing:
            if log:
                log(f"{month_label(ym)}: missing tiles {', '.join(missing)}; stopping here")
            break
        with ThreadPoolExecutor(max(1, workers)) as ex:
            month = list(ex.map(lambda t, f=files: ba.grid_tile(f[t], geom, RES), provenance["tiles"]))
        month = ba.sum_cells(pd.concat(month, ignore_index=True))
        if month.empty:
            raise AppendError(f"{month_label(ym)}: no burned or unmapped pixel in any tile")
        parts.append(month)
        done.append(ym)
    if not done:
        return []
    new = pa.Table.from_pandas(
        pd.concat(parts, ignore_index=True), schema=ba.OUT_SCHEMA, preserve_index=False
    )
    joined = pa.concat_tables([table.cast(ba.OUT_SCHEMA), new.cast(ba.OUT_SCHEMA)])
    joined = joined.sort_by([("cell_id", "ascending"), ("ym", "ascending")])
    tmp = root / (TABLE + ".tmp")
    pq.write_table(joined.replace_schema_metadata(table.schema.metadata), tmp, compression="zstd")
    os.replace(tmp, root / TABLE)
    provenance["period"]["end"] = month_label(done[-1])
    provenance["months"] += len(done)
    provenance["appended"].append(
        {
            "months": [month_label(ym) for ym in done],
            "date": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )
    provenance["files"][TABLE] = _file_record(root / TABLE)
    _write_json(root / PROVENANCE, provenance)
    return done
