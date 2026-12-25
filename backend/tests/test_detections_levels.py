"""Raw detections follow the grid's source rules: one level per satellite x month, SP or NRT filters."""

import json
from datetime import UTC, datetime

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import shape
from test_calendar_api import ROWS, make_layer
from test_grid_levels import rows, write

from firecal.api.app import create_app
from firecal.stages.calendar.area import PolygonArea
from firecal.stages.calendar.export import DETECTIONS_NOTE, DetectionsUnavailableError, _detections
from firecal.stages.calendar.service import CalendarRequest, resolve
from firecal.stages.grid import build_grid
from firecal.stages.grid.grid import cell_ids
from firecal.stages.grid.nrt_mask import FamilyMask, load_nrt_mask, save_nrt_mask
from firecal.stages.publish.areas import AreaDef
from firecal.stages.publish.export import PreloadedStore, export_static

PERIOD = "2011-11-01/2026-03-31"


def box(lon0, lat0, lon1, lat1):
    ring = [[lon0, lat0], [lon1, lat0], [lon1, lat1], [lon0, lat1], [lon0, lat0]]
    return {"type": "Polygon", "coordinates": [ring]}


WIDE = box(-66.0, -35.0, -61.0, -29.0)
SOUTH = box(-66.0, -45.0, -61.0, -40.0)


def recs(sat, sensor, day, n, level, **kw):
    typ = kw.pop("typ", None if level == "nrt" else 0)
    product = {"noaa20": "viirs-jpss1", "noaa21": "viirs-jpss2"}.get(sat)
    out = rows(sat, sensor, day, n, level, typ=typ, **kw)
    for i, r in enumerate(out):
        r["acq_datetime"] = datetime.fromisoformat(f"{day}T12:{i:02d}:00").replace(tzinfo=UTC)
        r["version"] = level
        if product:
            r["product"] = product
    return out


def put(root, level, data):
    for (product, year), g in pd.DataFrame(data).groupby(["product", "year"]):
        write(root, product, level, year, g.to_dict("records"))


def mask(directory, modis=True, viirs=True, cells=()):
    ids = np.array(sorted(cells), dtype="int64")
    save_nrt_mask(
        {
            "modis": FamilyMask("modis", modis, 0.01, 2, ids),
            "viirs": FamilyMask("viirs", viirs, 0.01, 2, np.empty(0, dtype="int64")),
        },
        {},
        directory,
    )


@pytest.fixture
def layer(tmp_path):
    make_layer(tmp_path / "harmonized", ROWS, PERIOD)
    return PreloadedStore(tmp_path / "harmonized")


@pytest.fixture
def root(tmp_path):
    return tmp_path / "firms" / "detections"


def get(store, root, geojson=WIDE, start="2026-01", end="2026-03", **kw):
    req = CalendarRequest(area=PolygonArea(geojson=geojson), start=start, end=end)
    return _detections(resolve(store, req), root, **kw)


def tally(df):
    month = pd.to_datetime(df["acq_date"]).dt.strftime("%Y-%m")
    return df.groupby([df["satellite"], month, df["version"]]).size().to_dict()


def test_area_only_years_appear(layer, root):
    put(root, "api-sp", recs("terra", "modis", "2026-01-05", 3, "api-sp"))
    assert tally(get(layer, root)) == {("terra", "2026-01", "api-sp"): 3}


def test_best_level_wins_per_satellite_month_without_duplicates(layer, root):
    put(root, "country-sp", recs("terra", "modis", "2026-01-05", 2, "country-sp"))
    put(root, "api-sp", recs("terra", "modis", "2026-01-05", 2, "api-sp"))
    put(root, "api-sp", recs("aqua", "modis", "2026-01-05", 3, "api-sp"))
    mask(root.parent)
    put(
        root,
        "nrt",
        recs("aqua", "modis", "2026-01-06", 4, "nrt") + recs("aqua", "modis", "2026-02-06", 5, "nrt"),
    )
    assert tally(get(layer, root)) == {
        ("terra", "2026-01", "country-sp"): 2,
        ("aqua", "2026-01", "api-sp"): 3,
        ("aqua", "2026-02", "nrt"): 5,
    }


def test_level_is_chosen_nationally_before_the_area_filter(layer, root):
    put(root, "api-sp", recs("terra", "modis", "2026-01-05", 2, "api-sp", lat=-42.05))
    mask(root.parent)
    put(
        root,
        "nrt",
        recs("terra", "modis", "2026-01-06", 4, "nrt") + recs("terra", "modis", "2026-02-06", 1, "nrt"),
    )
    assert tally(get(layer, root)) == {("terra", "2026-02", "nrt"): 1}
    assert tally(get(layer, root, SOUTH)) == {("terra", "2026-01", "api-sp"): 2}


def test_nrt_needs_an_accepted_mask(layer, root):
    put(
        root,
        "nrt",
        recs("terra", "modis", "2026-01-06", 2, "nrt") + recs("snpp", "viirs", "2026-01-06", 3, "nrt"),
    )
    assert get(layer, root).empty  # no mask file
    mask(root.parent, modis=False)
    assert tally(get(layer, root)) == {("snpp", "2026-01", "nrt"): 3}
    static = cell_ids(np.array([-31.42]), np.array([-64.32]), 0.01)
    mask(root.parent, cells=static)
    assert tally(get(layer, root)) == {("snpp", "2026-01", "nrt"): 3}
    mask(root.parent)
    assert len(get(layer, root)) == 5


def test_nrt_mask_dir_parameter(layer, root, tmp_path):
    put(root, "nrt", recs("terra", "modis", "2026-01-06", 2, "nrt"))
    mask(tmp_path / "elsewhere")
    assert get(layer, root).empty
    assert len(get(layer, root, mask_dir=tmp_path / "elsewhere")) == 2


def test_nrt_confidence_filter_still_applies(layer, root):
    mask(root.parent)
    put(root, "nrt", recs("snpp", "viirs", "2026-01-06", 2, "nrt", conf="low"))
    assert get(layer, root).empty


def test_noaa21_is_not_shown(layer, root):
    put(root, "api-sp", recs("noaa21", "viirs", "2026-01-06", 2, "api-sp"))
    with pytest.raises(DetectionsUnavailableError):
        get(layer, root)
    put(root, "api-sp", recs("noaa20", "viirs", "2026-01-06", 1, "api-sp"))
    assert set(get(layer, root)["satellite"]) == {"noaa20"}


def test_rows_equal_the_grid_counts(layer, root, tmp_path):
    static = cell_ids(np.array([-31.42]), np.array([-64.32]), 0.01)
    mask(root.parent, cells=static)
    put(
        root,
        "country-sp",
        recs("terra", "modis", "2025-12-05", 3, "country-sp")
        + recs("terra", "modis", "2025-12-05", 2, "country-sp", typ=2),
    )
    put(
        root,
        "api-sp",
        recs("terra", "modis", "2025-12-09", 4, "api-sp") + recs("aqua", "modis", "2026-01-05", 3, "api-sp"),
    )
    put(
        root,
        "nrt",
        recs("aqua", "modis", "2026-01-06", 4, "nrt")
        + recs("aqua", "modis", "2026-02-06", 5, "nrt")  # masked cell
        + recs("aqua", "modis", "2026-02-07", 2, "nrt", lat=-33.0)
        + recs("snpp", "viirs", "2026-02-07", 6, "nrt"),
    )
    build_grid(root, tmp_path / "grid", 0.1, nrt_mask=load_nrt_mask(root.parent))
    g = pq.read_table(tmp_path / "grid").to_pandas()
    grid = g.groupby([g["satellite"], pd.to_datetime(g["acq_date"]).dt.strftime("%Y-%m")])["count"].sum()
    df = get(layer, root, start="2025-12")
    raw = df.groupby([df["satellite"], pd.to_datetime(df["acq_date"]).dt.strftime("%Y-%m")]).size()
    assert raw.to_dict() == grid.to_dict() and grid.to_dict()


def test_api_returns_2026_points_and_the_note(layer, root):
    put(root, "api-sp", recs("terra", "modis", "2026-01-05", 3, "api-sp"))
    client = TestClient(create_app(root.parents[1], detections_dir=root))
    body = {"area": {"type": "polygon", "geojson": WIDE}, "month": "2026-01", "bbox": [-35, -29, -66, -61]}
    r = client.post("/detections", json=body).json()
    assert r["total"] == 3 and r["note"] == DETECTIONS_NOTE
    for text in ("near real time", "NOAA-21", "series leaves"):
        assert text in DETECTIONS_NOTE
    assert DETECTIONS_NOTE.isascii()


def test_static_export_writes_area_only_years(layer, root, tmp_path):
    put(root, "api-sp", recs("terra", "modis", "2026-01-05", 3, "api-sp"))
    mask(root.parent)
    put(root, "nrt", recs("aqua", "modis", "2026-02-06", 2, "nrt"))
    out = tmp_path / "static"
    export_static(
        out,
        layer,
        [AreaDef("p-test", "province", "Test", None, shape(WIDE))],
        None,
        {"source": "test"},
        generated_at=datetime(2026, 4, 1, tzinfo=UTC),
        detections_dir=root,
    )
    for month, n in (("2026-01", 3), ("2026-02", 2)):
        idx = json.loads((out / "detections" / month / "index.json").read_text())
        assert sum(idx["tiles"].values()) == n
        assert all((out / "detections" / month / f"{k}.json").is_file() for k in idx["tiles"])
    d = json.loads((out / "manifest.json").read_text())["detections"]
    assert d["months"] == 2 and d["available"] is True
    assert d["note"] == DETECTIONS_NOTE and "near real time" in d["source"]
