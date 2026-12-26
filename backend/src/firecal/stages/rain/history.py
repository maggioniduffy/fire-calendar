"""Committed monthly rainfall per province and department (`backend/reference/rain`).

The static export only needs the mean of each area, so its history is kept here (about 2 MB) instead of
downloading every CHIRPS month since 1991 on each deploy: in the first run on GitHub the server stopped
accepting connections after 74 files. `area_mm.parquet` has one float64 column per area, named by the
fingerprint of its 0.1 degree cells, and one row per month from `period.start`, with the values of
`service.area_rain` over the full table. `provenance.json` records source, period and hash. Later months
come from the ordinary table.
"""

import hashlib
import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from firecal import paths
from firecal.io import chirps
from firecal.stages.calendar.validated import cells_fingerprint
from firecal.stages.rain.service import area_rain
from firecal.stages.rain.table import YM, RainTable, month_key

TABLE = "area_mm.parquet"
PROVENANCE = "provenance.json"


class HistoryError(RuntimeError):
    """The committed history cannot be used, or cannot be written from this table."""


def default_dir() -> Path:
    return paths.REPO_ROOT / "backend" / "reference" / "rain"


def _index(ym: YM) -> int:
    return ym[0] * 12 + ym[1] - 1


def _ym(index: int) -> YM:
    return index // 12, index % 12 + 1


def _parse(text: str) -> YM:
    return int(text[:4]), int(text[5:])


@dataclass
class RainHistory:
    start: YM
    end: YM
    mm: dict[str, np.ndarray]  # cells fingerprint -> monthly mm


@dataclass
class ExtendedRain:
    """The history of the known areas followed by the later months of a table, if any."""

    history: RainHistory
    tail: RainTable | None

    @property
    def start(self) -> YM:
        return self.history.start

    @property
    def first_index(self) -> int:
        return _index(self.start)

    @property
    def end(self) -> YM:
        return self.history.end if self.tail is None else max(self.history.end, self.tail.end)

    def area_mm(self, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
        past = self.history.mm.get(cells_fingerprint(lat, lon))
        if past is None:
            raise HistoryError("an area is not in the committed rainfall history: run `firecal rain freeze`")
        out = np.full(_index(self.end) - self.first_index + 1, np.nan)
        out[: len(past)] = past
        if self.tail is not None:
            later = area_rain(self.tail, lat, lon)
            for k, value in enumerate(later, self.tail.first_index - self.first_index):
                if k >= len(past):
                    out[k] = value
        return out


def freeze(table: RainTable, areas: dict[str, tuple[np.ndarray, np.ndarray]], root: Path) -> dict:
    """Write the history of `areas` (id -> cell centres) from a full table."""
    if table.start != chirps.FIRST_YM:
        raise HistoryError(f"the table starts in {month_key(table.start)}, not {month_key(chirps.FIRST_YM)}")
    empty = np.flatnonzero(~np.isfinite(table.values).any(axis=1))
    if len(empty):
        raise HistoryError(f"the table has no data in {month_key(_ym(table.first_index + int(empty[0])))}")
    if (root / PROVENANCE).exists():
        past = json.loads((root / PROVENANCE).read_text())["period"]["end"]
        if _index(table.end) < _index(_parse(past)):
            raise HistoryError(
                f"the table ends in {month_key(table.end)}, before the committed history ({past})"
            )
    columns = {cells_fingerprint(lat, lon): area_rain(table, lat, lon) for lat, lon in areas.values()}
    root.mkdir(parents=True, exist_ok=True)
    tmp = root / (TABLE + ".tmp")
    pq.write_table(
        pa.table(dict(sorted(columns.items()))), tmp, compression="zstd", use_dictionary=False,
        column_encoding="BYTE_STREAM_SPLIT",
    )  # fmt: skip
    os.replace(tmp, root / TABLE)
    info = {
        "source": chirps.SOURCE,
        "license": chirps.LICENSE,
        "doi": chirps.DOI,
        "url": chirps.INFO_URL,
        "units": "mm per month, mean over the area",
        "period": {"start": month_key(table.start), "end": month_key(table.end)},
        "areas": len(areas),
        "created": datetime.now(UTC).isoformat(timespec="seconds"),
        "sha256": chirps.sha256_file(root / TABLE),
    }
    (root / PROVENANCE).write_text(json.dumps(info, indent=1) + "\n")
    return info


def load(root: Path | None = None) -> RainHistory | None:
    """The committed history; None when there is none."""
    root = root or default_dir()
    if not (root / PROVENANCE).exists():
        return None
    info = json.loads((root / PROVENANCE).read_text())
    data = (root / TABLE).read_bytes()
    if hashlib.sha256(data).hexdigest() != info["sha256"]:
        raise HistoryError(f"{TABLE}: sha256 differs from {PROVENANCE}")
    start, end = _parse(info["period"]["start"]), _parse(info["period"]["end"])
    t = pq.read_table(root / TABLE)
    if t.num_rows != _index(end) - _index(start) + 1:
        raise HistoryError(f"{TABLE}: rows do not match the period")
    return RainHistory(start, end, {c: t[c].to_numpy() for c in t.column_names})


def combine(history: RainHistory | None, table: RainTable | None) -> RainTable | ExtendedRain | None:
    """A table with data in every month of the history is used as it is; otherwise it only extends it.

    Months after the history are cut at the first one without data: the announced end never hides a gap.
    """
    if history is None or table is None:
        return table if history is None else ExtendedRain(history, None)
    has_data = {table.first_index + int(k) for k in np.flatnonzero(np.isfinite(table.values).any(axis=1))}
    last = _index(history.end)
    while last + 1 in has_data:
        last += 1
    table = RainTable(table.start, table.values[: max(last - table.first_index + 1, 0)])
    if has_data.issuperset(range(_index(history.start), _index(history.end) + 1)):
        return table
    return ExtendedRain(history, table if last > _index(history.end) else None)
