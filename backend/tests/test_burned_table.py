"""Burned area per area (SA8.7): committed table, payload, append, API and export. No network."""

import importlib.util
import json
import re
import sys
from datetime import UTC, date, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
import shapely
from fastapi.testclient import TestClient
from shapely.geometry import box
from typer.testing import CliRunner

from firecal.api.app import create_app
from firecal.cli import app as cli_app
from firecal.io import burned_area as ba
from firecal.io import enso
from firecal.stages.burned import service
from firecal.stages.burned import table as bt
from firecal.stages.grid.grid import cell_ids
from firecal.stages.publish.areas import AreaDef
from firecal.stages.publish.export import PreloadedStore, export_static

REPO = Path(__file__).resolve().parents[2]
SCRIPTS = REPO / "backend" / "scripts"
GENERATED = datetime(2026, 1, 1, tzinfo=UTC)
YEARS = range(2011, 2014)
AREAS = [
    AreaDef("p-test", "province", "Test", None, box(-65.5, -34.5, -61.5, -29.5)),
    AreaDef("d-test-norte", "department", "Norte", "p-test", box(-65.5, -32.0, -61.5, -29.5)),
]
# Two cells inside both areas, and one outside them.
LAT = np.array([-31.05, -31.15, -40.05])
LON = np.array([-64.05, -64.05, -64.05])
CELLS = cell_ids(LAT, LON, 0.1)
LAND = pd.DataFrame({"cell_id": CELLS, "land_px": [60, 40, 100]})


def ym(year: int, month: int) -> int:
    return year * 12 + month - 1


def rows(records) -> pd.DataFrame:
    """(cell index, ym, burned_px, unmapped_px) records as table rows."""
    return pd.DataFrame(
        [(CELLS[c], m, b, b * ba.PIXEL_AREA_KM2, u) for c, m, b, u in records],
        columns=["cell_id", "ym", "burned_px", "burned_km2", "unmapped_px"],
    )


def sample() -> bt.BurnedTable:
    """2000-11 to 2004-01 with 2001-03 absent; a far cell keeps the other months present."""
    records = [(2, m, 1, 0) for m in range(ym(2000, 11), ym(2004, 1) + 1) if m != ym(2001, 3)]
    records += [
        (0, ym(2001, 1), 10, 0),
        (1, ym(2001, 1), 5, 0),
        (0, ym(2001, 2), 4, 11),  # 11 % unmapped: flagged
        (0, ym(2001, 4), 4, 10),  # exactly 10 %: not flagged
        (0, ym(2001, 5), 4, 50),  # exactly 50 %: flagged, keeps its value
        (0, ym(2001, 6), 4, 51),  # above 50 %: no value
        (0, ym(2002, 1), 30, 0),
        (0, ym(2003, 1), 20, 0),
    ]
    return bt.from_frames(rows(records), LAND)


def payload(table=None, cells=slice(0, 2)) -> dict:
    return service.payload_for_cells(table or sample(), LAT[cells], LON[cells])


def at(out: dict, year: int, month: int):
    i = ym(year, month) - ym(2000, 11)
    return out["km2"][i], out["unmapped"][i], out["flags"][i]


def test_values_flags_zero_and_missing_month():
    out = payload()
    px = ba.PIXEL_AREA_KM2
    assert out["period"] == {"start": "2000-11", "end": "2004-01"} and len(out["km2"]) == 39
    assert out["n_cells"] == 2 and out["land_km2"] == round(100 * px, 1)
    assert at(out, 2001, 1) == (round(15 * px, 2), 0.0, None)
    assert at(out, 2001, 2) == (round(4 * px, 2), 0.11, "partial")
    assert at(out, 2001, 3) == (None, None, "no_data")  # month not in the table
    assert at(out, 2001, 4) == (round(4 * px, 2), 0.1, None)
    assert at(out, 2001, 5) == (round(4 * px, 2), 0.5, "partial")
    assert at(out, 2001, 6) == (None, 0.51, "no_value")
    assert at(out, 2001, 7) == (0.0, 0.0, None)  # absent cell of a present month: a true zero


def test_median_per_calendar_month_of_2001_2025_without_no_value_months():
    out = payload()
    px = ba.PIXEL_AREA_KM2
    # January 2001-2003: 15, 30, 20 pixels (2004 too, zero in these cells).
    assert out["median"][0] == round(float(np.median(np.round(np.array([15, 30, 20, 0]) * px, 2))), 2)
    # June: 2001 has no value (excluded); 2002 and 2003 are zeros. March: 2001 is absent.
    assert out["median"][5] == 0.0 and out["median"][2] == 0.0
    # November 2000 is before the median years.
    assert out["median"][10] == 0.0


def test_no_land_in_the_area_is_no_data_not_zero():
    out = service.payload_for_cells(sample(), np.array([-22.05]), np.array([-70.05]))
    assert out["land_km2"] == 0 and set(out["flags"]) == {"no_data"}
    assert set(out["km2"]) == {None} and out["median"] == [None] * 12


def test_land_tile_counts_everything_but_water_with_the_clip(tmp_path, monkeypatch):
    burn = np.full((ba.N_PIX, ba.N_PIX), ba.WATER, dtype=np.int16)
    burn[100, 100:110] = 250
    burn[100, 110:120] = 0
    burn[100, 120:130] = ba.UNMAPPED
    monkeypatch.setattr(ba, "read_burn_date", lambda p: burn)
    name = tmp_path / "MCD64A1.A2020245.h12v12.061.1.hdf"
    out = ba.land_tile(name, shapely.box(-180, -90, 180, 90))
    assert out["land_px"].sum() == 30
    assert out["land_px"].sum() == ba.land_tile(name)["land_px"].sum()
    assert len(ba.land_tile(name, shapely.box(0, 0, 1, 1))) == 0


def write_raw(raw: Path, months: list[int], tiles=("h12v12", "h13v12")) -> None:
    raw.mkdir(parents=True, exist_ok=True)
    granules = {}
    for m in months:
        year, month = m // 12, m % 12 + 1
        doy = date(year, month, 1).timetuple().tm_yday
        for t in tiles:
            title = f"MCD64A1.A{year}{doy:03d}.{t}.061.1"
            (raw / f"{title}.hdf").write_bytes(b"x")
            granules[title] = {"file": f"{title}.hdf", "sha256": "0", "ym": m}
    ba.save_manifest(raw, {"granules": granules})


def test_make_reference_and_append(tmp_path, monkeypatch):
    burn = np.zeros((ba.N_PIX, ba.N_PIX), dtype=np.int16)
    burn[100, 100:110] = 250
    monkeypatch.setattr(ba, "read_burn_date", lambda p: burn)
    geom = shapely.box(-180, -90, 180, 90)
    first, raw, out = ym(2020, 8), tmp_path / "raw", tmp_path / "ref"
    source = tmp_path / "mcd64a1_0.1.parquet"
    write_raw(raw, [first])
    one = ba.sum_cells(
        pd.concat([ba.grid_tile(p, geom) for p in sorted(raw.glob("*.hdf"))], ignore_index=True)
    )
    table = pa.Table.from_pandas(one, schema=ba.OUT_SCHEMA, preserve_index=False)
    pq.write_table(table.replace_schema_metadata({"clip": "sha256 abc"}), source)

    with pytest.raises(bt.AppendError, match="other boundaries"):
        bt.make_reference(source, raw, geom, "zzz", out)
    prov = bt.make_reference(source, raw, geom, "abc", out)
    assert (out / bt.TABLE).read_bytes() == source.read_bytes()
    assert prov["tiles"] == ["h12v12", "h13v12"] and prov["land_month"] == "2020-08"
    assert bt.load(out).land_px.sum() == 2 * ba.N_PIX * ba.N_PIX

    # 2020-09 complete, 2020-10 with a tile missing, 2020-11 complete: only September is appended.
    write_raw(raw, [first + 1, first + 3])
    man = ba.load_manifest(raw)
    partial = "MCD64A1.A2020275.h12v12.061.1"
    (raw / f"{partial}.hdf").write_bytes(b"x")
    man["granules"][partial] = {"file": f"{partial}.hdf", "sha256": "0", "ym": first + 2}
    ba.save_manifest(raw, man)
    lines: list[str] = []
    assert bt.append_months(out, raw, geom, "abc", first + 3, log=lines.append) == [first + 1]
    assert "2020-10: missing tiles h13v12" in lines[0]
    new = bt.load(out)
    assert list(new.months) == [first, first + 1]
    assert new.burned_km2[new.ym == first + 1].sum() == pytest.approx(20 * ba.PIXEL_AREA_KM2)
    prov = bt.read_provenance(out)
    assert prov["period"]["end"] == "2020-09" and prov["appended"][0]["months"] == ["2020-09"]
    assert prov["files"][bt.TABLE]["sha256"] == ba.sha256_file(out / bt.TABLE)
    with pytest.raises(bt.AppendError, match="boundaries"):
        bt.append_months(out, raw, geom, "other", first + 3)


def test_download_default_end_is_the_last_complete_month(monkeypatch):
    seen = {}
    monkeypatch.setattr(ba, "argentina_bbox", lambda: (0, 0, 1, 1))
    monkeypatch.setattr(ba, "cmr_granules", lambda bbox, s, e: seen.update(start=s, end=e) or [])
    monkeypatch.setattr(ba, "download_granules", lambda *a, **k: {})
    assert CliRunner().invoke(cli_app, ["burned", "download"]).exit_code == 0
    assert seen == {"start": (2000, 11), "end": ba.last_complete_month()}
    assert ba.last_complete_month(date(2026, 12, 25)) == (2026, 11)
    assert ba.last_complete_month(date(2027, 1, 2)) == (2026, 12)
    assert ba.LAST_YM == (2025, 12)  # the SA2.9 report keeps its end


# ---- the committed table -----------------------------------------------------------------------------------


def test_committed_table_matches_its_provenance_and_the_reports():
    root = bt.default_dir()
    prov = bt.read_provenance(root)
    for name, rec in prov["files"].items():
        assert ba.sha256_file(root / name) == rec["sha256"] and (root / name).stat().st_size == rec["bytes"]
    if not prov["appended"]:
        assert prov["files"][bt.TABLE]["sha256"] == prov["copied_from"]["sha256"]
    d = pq.read_table(root / bt.TABLE).to_pandas()
    months = np.unique(d["ym"])
    assert bt.month_label(int(months[0])) == prov["period"]["start"] == "2000-11"
    assert bt.month_label(int(months[-1])) == prov["period"]["end"]
    assert len(months) == prov["months"] == months[-1] - months[0] + 1
    # January-October per year, as published in reports/08/SA8.4.md section 5.
    text = (REPO / "reports" / "08" / "SA8.4.md").read_text(encoding="utf-8")
    report = {
        int(y): int(v.replace(",", ""))
        for y, v in re.findall(r"^\| (20\d\d) \| ([\d,]+) \|$", text.split("## 5. Context")[1], re.M)
    }
    jan_oct = d[d["ym"] % 12 <= 9].groupby(d["ym"] // 12)["burned_km2"].sum()
    assert len(report) == 26 and report[2026] == 9443
    assert {y: round(float(jan_oct[y])) for y in report} == report


# ---- API and export ----------------------------------------------------------------------------------------


def load_script(name: str):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules.setdefault(name, mod)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def world(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("burned-world")
    wf = load_script("web_fixtures")
    wf.build_layer(tmp, YEARS)
    oni = tmp / "enso" / "oni_monthly.parquet"
    wf.build_enso(oni)
    ref = tmp / "ref"
    ref.mkdir()
    records = [(0, ym(2011, m), m, 0) for m in range(1, 13)]
    pq.write_table(pa.Table.from_pandas(rows(records), preserve_index=False), ref / bt.TABLE)
    pq.write_table(pa.Table.from_pandas(LAND, preserve_index=False), ref / bt.LAND)
    (ref / bt.PROVENANCE).write_text("{}")
    store = PreloadedStore(tmp / "harmonized")
    args = dict(
        areas=AREAS, enso=enso.read_enso(oni), boundaries={"source": "test"}, workers=1,
        generated_at=GENERATED, detections_dir=tmp / "no-raw",
    )  # fmt: skip
    export_static(tmp / "plain", store, **args)
    export_static(tmp / "burned", store, burned=bt.load(ref), **args)
    client = TestClient(create_app(processed_dir=tmp, burned_dir=ref))
    return tmp, client, args, store, ref


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def files(root: Path) -> dict[str, bytes]:
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def test_existing_outputs_are_byte_identical(world):
    tmp, *_ = world
    plain, with_burned = files(tmp / "plain"), files(tmp / "burned")
    assert set(with_burned) - set(plain) == {"burned/p-test.json", "burned/d-test-norte.json"}
    assert {k for k in plain if plain[k] != with_burned[k]} == {"manifest.json"}
    a, b = read(tmp / "plain" / "manifest.json"), read(tmp / "burned" / "manifest.json")
    block = b.pop("burned")
    assert a == b and b["version"] == 1
    assert block["available"] is True and block["period"] == {"start": "2011-01", "end": "2011-12"}
    assert block["doi"] == ba.DOI


@pytest.mark.parametrize("area", AREAS, ids=lambda a: a.id)
def test_static_file_equals_the_api_answer(world, area):
    tmp, client, *_ = world
    r = client.post("/burned", json={"area": {"type": "polygon", "geojson": area.geojson}})
    assert r.status_code == 200
    out = read(tmp / "burned" / "burned" / f"{area.id}.json")
    assert out == r.json()
    assert out["km2"][7] == round(8 * ba.PIXEL_AREA_KM2, 2)
    assert "no es una evidencia independiente" in out["meta"]["note_es"]
    assert "not independent evidence" in out["meta"]["note_en"]


def test_api_errors(world, tmp_path):
    tmp, client, *_ = world
    missing = TestClient(create_app(processed_dir=tmp, burned_dir=tmp_path))
    assert missing.post("/burned", json={"preset": "cordoba"}).status_code == 503
    assert client.post("/burned", json={}).status_code == 422
    assert client.post("/burned", json={"preset": "nowhere"}).status_code == 422


def test_full_run_prunes_stale_burned_files(world, tmp_path):
    tmp, _, args, store, ref = world
    out = tmp_path / "out"
    (out / "burned").mkdir(parents=True)
    (out / "burned" / "d-gone.json").write_text("{}")
    export_static(out, store, burned=bt.load(ref), **args)
    assert sorted(p.name for p in (out / "burned").iterdir()) == ["d-test-norte.json", "p-test.json"]
    export_static(out, store, **args)
    assert list((out / "burned").iterdir()) == []
