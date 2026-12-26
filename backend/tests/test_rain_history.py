"""Committed rainfall history per area and the later months of a table (SA8.5)."""

import json

import numpy as np
import pytest
from typer.testing import CliRunner

from firecal.io import chirps
from firecal.stages.rain import cli, history, service
from firecal.stages.rain.table import LAT0, LON0, NCOLS, NROWS, RainTable

LAT = LAT0 + 0.05 + 0.1 * np.array([200, 200, 201])
LON = LON0 + 0.05 + 0.1 * np.array([100, 101, 100])
N = 40  # months: 1991-01..1994-04


def full(n: int = N) -> RainTable:
    values = np.random.default_rng(1).gamma(2.0, 40.0, (N, NROWS * NCOLS)).astype(np.float32)
    return RainTable((1991, 1), values[:n])


@pytest.fixture
def root(tmp_path):
    t = full(37)  # history to 1994-01
    history.freeze(t, {"p-a": (LAT, LON)}, tmp_path)
    return tmp_path


def test_history_alone_and_with_later_months_equal_the_full_table(root):
    past = history.load(root)
    assert (past.start, past.end) == ((1991, 1), (1994, 1))
    tail = RainTable((1994, 2), full().values[37:])
    for table, want in ((None, full(37)), (tail, full())):
        got = history.combine(past, table)
        assert service.payload_for_cells(got, LAT, LON) == service.payload_for_cells(want, LAT, LON)


def test_a_truncated_table_does_not_shorten_the_history(root):
    got = history.combine(history.load(root), full(12))
    assert got.end == (1994, 1) and np.isfinite(got.area_mm(LAT, LON)).all()


def test_a_full_table_or_no_history_leaves_the_table(root):
    t = full()
    got = history.combine(history.load(root), t)
    assert isinstance(got, RainTable) and got.start == t.start and np.array_equal(got.values, t.values)
    assert history.combine(None, t) is t


def test_a_gap_after_the_history_ends_the_series_there(root):
    past, values = history.load(root), full().values
    got = history.combine(past, RainTable((1994, 3), values[38:]))  # 1994-02 missing before the table
    assert got.end == (1994, 1)
    values[38] = np.nan  # 1994-03 missing inside it
    for table in (RainTable((1994, 2), values[37:]), RainTable((1991, 1), values)):
        got = history.combine(past, table)
        assert got.end == (1994, 2)
        assert service.payload_for_cells(got, LAT, LON) == service.payload_for_cells(full(38), LAT, LON)


def test_a_gap_inside_the_history_is_filled_by_it(root):
    t = full()
    t.values[5] = np.nan
    got = history.combine(history.load(root), t)
    assert got.end == (1994, 4)
    assert service.payload_for_cells(got, LAT, LON) == service.payload_for_cells(full(), LAT, LON)


def test_unknown_area_and_changed_file_fail(root):
    got = history.combine(history.load(root), None)
    with pytest.raises(history.HistoryError, match="firecal rain freeze"):
        got.area_mm(LAT[:2], LON[:2])
    info = json.loads((root / history.PROVENANCE).read_text())
    (root / history.PROVENANCE).write_text(json.dumps(info | {"sha256": "0"}))
    with pytest.raises(history.HistoryError, match="sha256"):
        history.load(root)


def test_freeze_needs_a_complete_table(tmp_path):
    t = full()
    t.values[5] = np.nan
    with pytest.raises(history.HistoryError, match="1991-06"):
        history.freeze(t, {"p-a": (LAT, LON)}, tmp_path)
    with pytest.raises(history.HistoryError, match="1992-01"):
        history.freeze(RainTable((1992, 1), full().values), {"p-a": (LAT, LON)}, tmp_path)


def test_freeze_does_not_shorten_the_history(root):
    with pytest.raises(history.HistoryError, match="1991-12"):
        history.freeze(full(12), {"p-a": (LAT, LON)}, root)
    assert history.load(root).end == (1994, 1)


@pytest.mark.parametrize(("args", "first"), [([], (1991, 1)), (["--after-history"], (2026, 12))])
def test_download_after_history_asks_only_for_later_months(monkeypatch, tmp_path, args, first):
    asked = []
    monkeypatch.setenv("FIRECAL_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(cli.history, "load", lambda: history.RainHistory((1991, 1), (2026, 11), {}))
    monkeypatch.setattr(chirps, "download", lambda months, *a, **k: asked.extend(months) or {"error": 0})
    assert CliRunner().invoke(cli.rain_app, ["download", "--end", "2027-01", *args]).exit_code == 0
    assert (asked[0], asked[-1]) == (first, (2027, 1))
