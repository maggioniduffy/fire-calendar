"""SA8.3b: the validated bands of provinces and departments in the calendar payload. Synthetic data only,
except the committed frozen file, which must load without `data/`."""

import json
import re
import shutil
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import box
from test_area_bands import synthetic

from firecal.api.app import create_app
from firecal.layers.manifest import LayerManifest
from firecal.paths import REPO_ROOT
from firecal.stages.calendar.area import PolygonArea
from firecal.stages.calendar.service import cell_centers_in
from firecal.stages.calendar.validated import cells_fingerprint, load_area_bands
from firecal.stages.harmonize import area_bands as ab
from firecal.stages.harmonize.area_bands_freeze import department_bounds, write_frozen
from firecal.stages.harmonize.evaluate import PAIRS, pair_data
from firecal.stages.harmonize.intervals import BinnedConformal, conformal_from_residuals
from firecal.stages.harmonize.scale_factor import fit_factors
from firecal.stages.harmonize.series import CalibrationIntegrityError, _binned_to_dict
from firecal.stages.publish.areas import AreaDef
from firecal.stages.publish.export import PreloadedStore, export_static

VERSION = "synthetic-1"
YEARS = range(2009, 2014)
AREAS = [
    AreaDef("p-test", "province", "Test", None, box(-65.5, -34.5, -61.5, -29.5)),
    AreaDef("d-test-norte", "department", "Norte", "p-test", box(-65.5, -32.0, -61.5, -29.5)),
    AreaDef("d-test-sur", "department", "Sur", "p-test", box(-65.5, -34.5, -61.5, -32.0)),
]
CELLS = [(-34.05, -64.05), (-33.05, -62.05), (-31.05, -64.05), (-30.05, -63.05)]


def series() -> pd.DataFrame:
    """2009-01..06 Terra only; 2009-07..2012-01 VIIRS-eq from Terra+Aqua; observed from 2012-02;
    2013-11 MODIS-eq from S-NPP and 2013-12 from NOAA-20; 2010-03 without any cell in the north."""
    rows = []
    for year in YEARS:
        for month in range(1, 13):
            viirs = (year, month) >= (2012, 2)
            late_m = year == 2013 and month >= 11
            source = (
                "none" if not viirs else ("noaa20_transferred" if (year, month) == (2013, 12) else "snpp")
            )
            sats = "terra" if (year, month) <= (2009, 6) else ("none" if late_m else "terra+aqua")
            for i, (la, lo) in enumerate(CELLS):
                if (year, month) == (2010, 3) and la > -32.0:
                    continue
                n = float(3 + i + month)
                rows.append(
                    {
                        "year": year, "month": month, "cell_id": i, "cell_lat": la, "cell_lon": lo,
                        "modis_reported": np.nan if late_m else n,
                        "viirs_reported": 2 * n if viirs else np.nan,
                        "modis_eq": n, "viirs_eq": 2 * n,
                        "modis_eq_estimated": late_m, "viirs_eq_estimated": source != "snpp",
                        "modis_sats": sats, "viirs_source": source,
                    }
                )  # fmt: skip
    return pd.DataFrame(rows)


def build_layer(processed: Path) -> None:
    from firecal.stages.harmonize.regions import block_ids

    root = processed / "harmonized"
    df = series()
    (root / "series").mkdir(parents=True)
    for year, g in df.groupby("year"):
        g.to_parquet(root / "series" / f"{year}.parquet")
    blocks = []
    for target in ("viirs_eq", "modis_eq"):
        e = df[df[f"{target}_estimated"]].copy()
        e["block"] = block_ids(e["cell_lat"].to_numpy(), e["cell_lon"].to_numpy())
        blocks.append(e.rename(columns={target: "estimate"}).assign(target=target, nominal=0.8))
    e = pd.concat(blocks)
    for name, keys in (("band_block_month", ["year", "month"]), ("band_block_year", ["year"])):
        t = e.groupby([*keys, "block", "target", "nominal"], as_index=False)["estimate"].sum()
        t["lo"], t["hi"] = t["estimate"] * 0.7, t["estimate"] * 1.4
        (root / name).mkdir()
        for y, g in t.groupby("year"):
            g.to_parquet(root / name / f"{y}.parquet")
    (root / "manifest.json").write_text(
        LayerManifest(
            id="harmonized", title="SYNTHETIC", kind="series", source="SYNTHETIC",
            period=f"{YEARS[0]}-01-01/{YEARS[-1]}-12-31", license="synthetic",
            updated_at=datetime(2026, 1, 1, tzinfo=UTC),
            files=[f"series/{y}.parquet" for y in YEARS], method="synthetic", calibration_version=VERSION,
        ).model_dump_json()
    )  # fmt: skip


def bounds(lo: float, hi: float) -> dict:
    one = np.array([1.0])
    return _binned_to_dict(
        BinnedConformal(np.empty(0), lo * one, hi * one, np.array([100]), np.array([False]), 0.0)
    )


def payload(coverage: dict[str, tuple[float, float]]) -> dict:
    """A frozen file for the synthetic areas; `coverage` is (month, year) per area id."""
    directions = ("modis_to_viirs", "viirs_to_modis")
    areas = {}
    for a in AREAS:
        month, year = coverage[a.id]
        areas[a.id] = {
            "kind": a.kind,
            "cells_sha256": cells_fingerprint(*cell_centers_in(PolygonArea(geojson=a.geojson))),
            "coverage": {d: {"month": month, "year": year} for d in directions},
        }
    group = {
        "province": {d: {"month": True, "year": True} for d in directions},
        "department": {d: {"month": d == "modis_to_viirs", "year": True} for d in directions},
    }
    return {
        "calibration_version": VERSION,
        "created": "2026-01-01",
        "period": {"start": "2012-02", "end": "2025-12"},
        "nominal_coverage": 0.8,
        "min_area_coverage": 0.7,
        "median_department_km2": 5000.0,
        "group_passes": group,
        "department_bounds": {d: {"month": bounds(0.5, 2.0), "year": bounds(0.8, 1.5)} for d in directions},
        "areas": areas,
    }


GOOD = {"p-test": (0.85, 0.85), "d-test-norte": (0.8, 0.3), "d-test-sur": (0.43, 0.9)}


@pytest.fixture(scope="module")
def world(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("bands-world")
    build_layer(tmp)
    write_frozen(payload(GOOD), tmp / "bands")
    (tmp / "nobands").mkdir()
    app = {"processed_dir": tmp, "enso_path": tmp / "no-oni"}
    client = TestClient(create_app(**app, bands_dir=tmp / "bands"))
    plain = TestClient(create_app(**app, bands_dir=tmp / "nobands"))
    return tmp, client, plain


def post(client, geojson, scale="viirs_eq", **extra) -> dict:
    body = {"area": {"type": "polygon", "geojson": geojson}, "scale": scale, **extra}
    r = client.post("/calendar", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def by_month(rows):
    return {(r["year"], r["month"]): r for r in rows}


@pytest.mark.parametrize("scale", ["viirs_eq", "modis_eq"])
def test_province_numbers_are_unchanged_and_rows_are_labelled_by_route(world, scale):
    _, client, plain = world
    new, old = post(client, AREAS[0].geojson, scale), post(plain, AREAS[0].geojson, scale)
    for period in ("month", "year"):
        added = {"verified", "route"}
        strip = [{k: v for k, v in r.items() if k not in added} for r in new["band"][period]]
        assert strip == [{k: v for k, v in r.items() if k != "verified"} for r in old["band"][period]]
    assert new["band"]["band_method"] == "block_proportional"
    assert new["band"]["verified"] is True and old["band"]["verified"] is False
    assert new["months"] == old["months"]
    month = by_month(new["band"]["month"])
    if scale == "viirs_eq":
        assert month[2009, 3]["route"] == "terra_to_viirs" and month[2009, 3]["verified"] is False
        assert month[2010, 5]["route"] == "modis_to_viirs" and month[2010, 5]["verified"] is True
    else:
        assert month[2013, 11]["route"] == "viirs_to_modis" and month[2013, 11]["verified"] is True
        assert month[2013, 12]["route"] == "noaa20_to_modis" and month[2013, 12]["verified"] is False


def test_department_band_is_method_b_on_the_shown_estimate(world):
    _, client, _ = world
    p = post(client, AREAS[1].geojson)
    shown = {(m["year"], m["month"]): m["viirs_eq"] for m in p["months"]}
    month = by_month(p["band"]["month"])
    for key, row in month.items():
        assert row["estimate"] == shown[key]
        assert (row["lo"], row["hi"]) == (0.5 * shown[key], 2.0 * shown[key])
        assert row["band_method"] == "area_conformal"
    assert (2010, 3) not in month  # no hot spot of the source sensor: no band, not zeros
    assert (2012, 2) not in month  # observed
    assert p["band"]["band_method"] == "area_conformal" and p["band"]["verified"] is True
    assert month[2009, 2]["verified"] is False and month[2010, 1]["verified"] is True
    assert p["band"]["area_validation"]["area_id"] == "d-test-norte"


def test_department_year_band_only_when_every_month_is_estimated(world):
    _, client, _ = world
    p = post(client, AREAS[1].geojson)
    years = {r["year"]: r for r in p["band"]["year"]}
    totals = {y["year"]: y["viirs_eq"] for y in p["years"]}
    assert set(years) == {2009, 2010, 2011}  # 2012 mixes estimated and observed, 2013 is observed
    assert (years[2010]["estimate"], years[2010]["lo"]) == (totals[2010], 0.8 * totals[2010])
    # the department's own yearly coverage (0.3) does not decide, the monthly one does;
    # Terra-only months make 2009 unverified
    assert years[2010]["verified"] is True and years[2009]["verified"] is False
    part = post(client, AREAS[1].geojson, start="2010-01", end="2010-06")["band"]["year"]
    assert [(r["year"], r["verified"]) for r in part] == [(2010, False)]  # fewer than 12 months


def test_area_under_70_percent_is_unverified_and_says_why(world, tmp_path):
    tmp, client, _ = world
    band = post(client, AREAS[2].geojson)["band"]
    assert band["verified"] is False and band["month"]
    assert not any(r["verified"] for r in band["month"])
    assert band["year"] and not any(r["verified"] for r in band["year"])  # the monthly figure decides both
    assert "43 %" in band["note_es"] and "43%" in band["note_en"]
    write_frozen(payload(GOOD | {"p-test": (0.5, 0.9)}), tmp_path)
    low = post(
        TestClient(create_app(processed_dir=tmp, bands_dir=tmp_path, enso_path=tmp / "no-oni")),
        AREAS[0].geojson,
    )["band"]
    assert low["verified"] is False and "50 %" in low["note_es"] and "50%" in low["note_en"]
    assert any(r["verified"] for r in low["year"])  # the yearly figure passes


def test_department_modis_eq_has_no_monthly_band(world):
    _, client, _ = world
    band = post(client, AREAS[1].geojson, "modis_eq")["band"]
    assert band["month"] == [] and band["verified"] is False
    assert "No hay banda mensual" in band["note_es"] and "no monthly band" in band["note_en"]
    assert band["year"] == []  # no year of the synthetic series is estimated in full


def test_notes_say_the_period_limit_in_both_languages(world):
    _, client, _ = world
    for area in AREAS:
        band = post(client, area.geojson)["band"]
        assert "no prueba la cobertura en 2000-2011" in band["note_es"]
        assert "does not prove coverage on 2000-2011" in band["note_en"]


def test_drawn_polygon_keeps_method_a_unverified(world):
    _, client, plain = world
    drawn = box(-65.5, -34.5, -62.5, -29.5).__geo_interface__
    drawn = json.loads(json.dumps(drawn))
    assert post(client, drawn) == post(plain, drawn)
    small = json.loads(json.dumps(box(-64.3, -31.3, -63.8, -30.8).__geo_interface__))  # under 5000 km2
    new, old = post(client, small)["band"], post(plain, small)["band"]
    assert (new["month"], new["year"], new["verified"]) == (old["month"], old["year"], False)
    assert new["note_es"].startswith(old["note_es"]) and "demasiado angosta" in new["note_es"]
    assert "too narrow" in new["note_en"]
    preset = client.post("/calendar", json={"preset": "cordoba"}).json()["band"]
    assert preset["verified"] is False and "area_validation" not in preset


def test_api_equals_export(world, tmp_path):
    tmp, client, _ = world
    store = PreloadedStore(tmp / "harmonized")
    export_static(tmp_path, store, AREAS, None, {}, include_detections=False, bands_dir=tmp / "bands")
    for area in AREAS:
        for scale in ("viirs_eq", "modis_eq"):
            got = json.loads((tmp_path / "calendar" / area.id / f"{scale}.json").read_text())
            assert got == post(client, area.geojson, scale)


def test_a_file_of_another_calibration_or_changed_is_not_used(world, tmp_path):
    tmp, _, _ = world
    assert load_area_bands("sf-other", tmp / "bands") is None
    shutil.copytree(tmp / "bands", tmp_path / "b")
    f = tmp_path / "b" / f"area-bands-{VERSION}.json"
    f.write_text(f.read_text().replace('"min_area_coverage":0.7', '"min_area_coverage":0.1'))
    with pytest.raises(CalibrationIntegrityError):
        load_area_bands(VERSION, tmp_path / "b")
    with pytest.raises(FileExistsError):
        write_frozen(payload(GOOD), tmp / "bands")


def test_committed_file_loads_without_data_and_matches_the_report(monkeypatch, tmp_path):
    monkeypatch.setenv("FIRECAL_DATA_DIR", str(tmp_path / "nothing"))
    version = re.search(r"^CALIBRATION \?= (\S+)", (REPO_ROOT / "Makefile").read_text(), re.M)[1]
    bands = load_area_bands(version)
    assert bands is not None
    areas = {a.id: a for a in bands.areas.values()}
    kinds = [a.kind for a in areas.values()]
    assert (kinds.count("province"), kinds.count("department")) == (24, 489)
    # reports/08/SA8.3.md, "Areas with the worst coverage"
    assert round(areas["p-neuquen"].coverage["modis_to_viirs"]["month"], 3) == 0.425
    assert round(areas["d-neuquen-anelo"].coverage["modis_to_viirs"]["month"], 3) == 0.228
    assert not bands.area_ok(areas["p-neuquen"], "modis_to_viirs", "month")
    assert bands.area_ok(areas["p-cordoba"], "modis_to_viirs", "month")
    assert not bands.passes("department", "viirs_to_modis", "month")


def test_department_bounds_are_the_sa83_fit_on_every_month():
    cube, cells, areas = synthetic(years=range(2012, 2018), n_areas=12)
    pair = PAIRS["modis_to_viirs"]
    d = pair_data(cube, pair)
    train = np.ones(len(d.ym), dtype=bool)
    fac = fit_factors(d.src, d.tgt, d.month_idx, train, 100.0)

    class Frozen:
        k, f = 100.0, np.round(fac.f, 8)

    class Cal:
        version, blocks, pairs = "x", cube.blocks, {"modis_to_viirs": Frozen}

    got = department_bounds(cube, cells, areas, "modis_to_viirs", Cal)
    member = areas.member[areas.kinds == "department"]
    sel = np.searchsorted(cube.ym, d.ym)
    n = len(cube.blocks)
    s = ab.area_block_sum(cells.total(pair.src)[sel], member, cells.block, n)
    obs = ab.area_block_sum(cells.total(pair.tgt)[sel], member, cells.block, n).sum(axis=(2, 3))
    res = ab.area_residuals(d.src, d.tgt, d.dates, d.month_idx, train, 100.0, s, obs)
    want = conformal_from_residuals(res, np.zeros((1, 1)))
    np.testing.assert_array_equal(got["month"].lo, want.calib_month.lo)
    np.testing.assert_array_equal(got["year"].hi, want.calib_year.hi)
    Frozen.f = Frozen.f * 1.01
    with pytest.raises(ValueError, match="do not reproduce"):
        department_bounds(cube, cells, areas, "modis_to_viirs", Cal)
