"""rain/{id}.json: additive to the static export (manifest v1) and equal to the API answer."""

import importlib.util
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import box

from firecal.api.app import create_app
from firecal.io import enso
from firecal.stages.publish.areas import AreaDef
from firecal.stages.publish.export import PreloadedStore, export_static
from firecal.stages.rain import service
from firecal.stages.rain import table as rt

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
GENERATED = datetime(2026, 1, 1, tzinfo=UTC)
YEARS = range(2011, 2014)
AREAS = [
    AreaDef("p-test", "province", "Test", None, box(-65.5, -34.5, -61.5, -29.5)),
    AreaDef("d-test-norte", "department", "Norte", "p-test", box(-65.5, -32.0, -61.5, -29.5)),
]


def load_script(name: str):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules.setdefault(name, mod)
    spec.loader.exec_module(mod)
    return mod


def write_rain(root: Path) -> None:
    rng = np.random.default_rng(1)
    cells = np.full(rt.NROWS * rt.NCOLS, np.nan, dtype=np.float32)
    months = {}
    for y in range(1991, 2023):
        for m in range(1, 13):
            if (y, m) == (2022, 5):
                continue  # not published
            cells[:] = rng.gamma(2.0, 30.0)
            months[(y, m)] = {"sha256": f"{y}-{m}"}
            rt.write_month(root, (y, m), cells)
    rt.write_index(root, months)


@pytest.fixture(scope="module")
def world(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("rain-world")
    wf = load_script("web_fixtures")
    wf.build_layer(tmp, YEARS)
    oni = tmp / "enso" / "oni_monthly.parquet"
    wf.build_enso(oni)
    write_rain(tmp / "rain")
    store = PreloadedStore(tmp / "harmonized")
    args = dict(
        areas=AREAS, enso=enso.read_enso(oni), boundaries={"source": "test"}, workers=1,
        generated_at=GENERATED, detections_dir=tmp / "no-raw",
    )  # fmt: skip
    export_static(tmp / "plain", store, **args)
    export_static(tmp / "wet", store, rain=rt.load(tmp / "rain"), **args)
    client = TestClient(create_app(processed_dir=tmp, rain_dir=tmp / "rain"))
    return tmp, client, args, store


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def files(root: Path) -> dict[str, bytes]:
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def test_existing_outputs_are_byte_identical(world):
    tmp, *_ = world
    plain, wet = files(tmp / "plain"), files(tmp / "wet")
    assert set(wet) - set(plain) == {"rain/p-test.json", "rain/d-test-norte.json"}
    assert {k for k in plain if plain[k] != wet[k]} == {"manifest.json"}
    a, b = read(tmp / "plain" / "manifest.json"), read(tmp / "wet" / "manifest.json")
    block = b.pop("rain")
    assert a == b and b["version"] == 1
    assert block["available"] is True and block["period"] == {"start": "1991-01", "end": "2022-12"}


@pytest.mark.parametrize("area", AREAS, ids=lambda a: a.id)
def test_static_equals_api(world, area):
    tmp, client, *_ = world
    r = client.post("/rain", json={"area": {"type": "polygon", "geojson": area.geojson}})
    assert r.status_code == 200, r.text
    assert read(tmp / "wet" / "rain" / f"{area.id}.json") == r.json()


def test_payload(world):
    tmp, *_ = world
    p = read(tmp / "wet" / "rain" / "p-test.json")
    n = 32 * 12
    assert p["period"] == {"start": "1991-01", "end": "2022-12"}
    assert len(p["mm"]) == len(p["spi3"]["values"]) == len(p["spi6"]["values"]) == n
    hole = (2022 - 1991) * 12 + 4
    assert p["mm"][hole] is None
    assert p["spi3"]["values"][hole : hole + 3] == [None] * 3 and p["spi3"]["values"][hole + 3] is not None
    assert len(p["spi3"]["arid"]) == len(p["spi3"]["no_spi"]) == 12
    assert p["meta"]["source"] and p["meta"]["license"] == "CC BY 4.0"
    assert p["meta"]["reference"] == "1991-2020" and p["meta"]["units"] == "mm"
    assert p["meta"]["note_es"] and p["meta"]["note_en"]
    assert (tmp / "wet" / "rain" / "p-test.json").stat().st_size < 20_000


def test_area_rain_weights_cells_by_cos_latitude():
    lat, lon = np.array([-55.95, -25.05]), np.array([-73.95, -60.05])
    i, j = rt.cell_index(lat, lon)
    values = np.full((2, rt.NROWS * rt.NCOLS), np.nan, dtype=np.float32)
    values[0, i * rt.NCOLS + j] = [10.0, 40.0]
    values[1, i[0] * rt.NCOLS + j[0]] = 10.0  # the other cell has no data that month
    out = service.area_rain(rt.RainTable((2000, 1), values), lat, lon)
    w = np.cos(np.radians(lat))
    assert out[0] == pytest.approx((10 * w[0] + 40 * w[1]) / w.sum())
    assert out[1] == pytest.approx(10.0)


def test_api_without_table_is_503_and_small_area_422(world, tmp_path):
    tmp, client, *_ = world
    body = {"area": {"type": "polygon", "geojson": AREAS[0].geojson}}
    assert (
        TestClient(create_app(processed_dir=tmp, rain_dir=tmp_path)).post("/rain", json=body).status_code
        == 503
    )
    assert client.post("/rain", json={}).status_code == 422


def test_full_run_prunes_stale_rain_files(world, tmp_path):
    tmp, _, args, store = world
    out = tmp_path / "out"
    (out / "rain").mkdir(parents=True)
    (out / "rain" / "d-gone.json").write_text("{}")
    export_static(out, store, rain=rt.load(tmp / "rain"), **args)
    assert not (out / "rain" / "d-gone.json").exists()
