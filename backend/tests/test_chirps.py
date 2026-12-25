"""CHIRPS download, raster reading and the 0.1 degree table: synthetic rasters, no network."""

import hashlib
import json
from datetime import date

import httpx
import numpy as np
import pytest
from PIL import Image
from PIL.TiffImagePlugin import ImageFileDirectory_v2

from firecal.io import chirps
from firecal.stages.rain import table as rt

NODATA = -9999.0


def write_tif(path, values: np.ndarray, west: float, north: float, res: float = 0.05) -> None:
    ifd = ImageFileDirectory_v2()
    ifd[33550], ifd.tagtype[33550] = (res, res, 0.0), 12
    ifd[33922], ifd.tagtype[33922] = (0.0, 0.0, 0.0, west, north, 0.0), 12
    Image.fromarray(np.asarray(values, dtype=np.float32)).save(path, compression="tiff_lzw", tiffinfo=ifd)


def test_url_and_months():
    assert chirps.url((2026, 3)) == (
        "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/monthly/latam/tifs/chirps-v3.0.2026.03.tif"
    )
    assert chirps.months_between((1991, 11), (1992, 2)) == [(1991, 11), (1991, 12), (1992, 1), (1992, 2)]
    assert chirps.last_complete_month(date(2026, 1, 3)) == (2025, 12)
    assert chirps.last_complete_month(date(2026, 12, 25)) == (2026, 11)


def test_read_raster(tmp_path):
    a = np.array([[1.5, NODATA], [0.0, 3.0]])
    write_tif(tmp_path / "a.tif", a, -64.0, -31.0)
    r = chirps.read_raster(tmp_path / "a.tif")
    assert (r.west, r.north, r.res) == (-64.0, -31.0, 0.05)
    np.testing.assert_array_equal(r.values, np.array([[1.5, np.nan], [0.0, 3.0]], dtype=np.float32))


def test_pixel_to_cell_means_skip_nodata_and_rows_run_south_to_north(tmp_path):
    # Two cells in latitude by two in longitude, 4x4 pixels; north row of the raster first.
    a = np.array(
        [
            [10, 20, NODATA, NODATA],
            [30, 40, NODATA, NODATA],
            [1, NODATA, 5, 5],
            [NODATA, 3, 5, 9],
        ],
        dtype=float,
    )
    write_tif(tmp_path / "a.tif", a, -74.0, -55.8)  # covers lat -56.0..-55.8, lon -74.0..-73.8
    cells = rt.to_cells(chirps.read_raster(tmp_path / "a.tif"))
    assert cells.shape == (rt.NROWS * rt.NCOLS,)
    grid = cells.reshape(rt.NROWS, rt.NCOLS)
    assert grid[0, 0] == pytest.approx(2.0)  # south-west: mean of 1 and 3
    assert grid[0, 1] == pytest.approx(6.0)
    assert grid[1, 0] == pytest.approx(25.0)  # north-west
    assert np.isnan(grid[1, 1])  # all nodata
    assert np.isfinite(grid).sum() == 3
    i, j = rt.cell_index(np.array([-55.95, -55.85]), np.array([-73.85, -73.95]))
    np.testing.assert_array_equal(i * rt.NCOLS + j, [1, rt.NCOLS])


def test_raster_larger_than_the_domain_is_cropped(tmp_path):
    a = np.full((4, 4), 7.0)
    a[:, :2] = 100.0  # west of the domain
    write_tif(tmp_path / "a.tif", a, -74.1, -55.8)
    grid = rt.to_cells(chirps.read_raster(tmp_path / "a.tif")).reshape(rt.NROWS, rt.NCOLS)
    assert grid[0, 0] == pytest.approx(7.0)
    assert np.isfinite(grid).sum() == 2


# ---------------------------------------------------------------- download


class Server:
    def __init__(self):
        self.files = {chirps.filename((2000, m)): b"II*\x00" + bytes([m]) * 10 for m in (1, 2)}
        self.gets: list[str] = []
        self.etag = "v1"

    def __call__(self, request: httpx.Request) -> httpx.Response:
        name = request.url.path.rsplit("/", 1)[1]
        body = self.files.get(name)
        if body is None:
            return httpx.Response(404)
        headers = {
            "content-length": str(len(body)),
            "etag": self.etag,
            "last-modified": "Wed, 01 Mar 2000 00:00:00 GMT",
        }
        if request.method == "HEAD":
            return httpx.Response(200, headers=headers)
        self.gets.append(name)
        return httpx.Response(200, headers=headers, content=body)


MONTHS = [(2000, 1), (2000, 2), (2000, 3)]


def run(server, dest, **kw):
    factory = lambda: httpx.Client(transport=httpx.MockTransport(server))  # noqa: E731
    return chirps.download(MONTHS, dest, client_factory=factory, sleep=lambda s: None, **kw)


def test_download_is_resumable_and_unpublished_months_are_not_errors(tmp_path):
    server = Server()
    assert run(server, tmp_path) == {"downloaded": 2, "unchanged": 0, "not_published": 1, "error": 0}
    man = json.loads((tmp_path / "manifest.json").read_text())
    rec = man["files"][chirps.filename((2000, 1))]
    body = server.files[chirps.filename((2000, 1))]
    assert rec["size"] == len(body) and rec["sha256"] == hashlib.sha256(body).hexdigest()
    assert rec["url"] == chirps.url((2000, 1)) and rec["etag"] == "v1" and rec["retrieved_at"]
    assert not list(tmp_path.glob("*.part"))
    server.gets.clear()
    assert run(server, tmp_path)["unchanged"] == 2
    assert server.gets == []


def test_changed_month_is_downloaded_again(tmp_path):
    server = Server()
    run(server, tmp_path)
    server.gets.clear()
    server.etag = "v2"
    assert run(server, tmp_path)["downloaded"] == 2


def test_month_known_to_the_table_is_not_downloaded_without_raw_files(tmp_path):
    server = Server()
    run(server, tmp_path / "first")
    man = json.loads((tmp_path / "first" / "manifest.json").read_text())["files"]
    server.gets.clear()
    assert run(server, tmp_path / "second", known=man)["unchanged"] == 2
    assert server.gets == []


def test_hole_before_a_published_month_and_html_answers_are_errors(tmp_path):
    server = Server()
    del server.files[chirps.filename((2000, 1))]
    assert run(server, tmp_path / "a") == {"downloaded": 1, "unchanged": 0, "not_published": 1, "error": 1}
    server = Server()
    server.files[chirps.filename((2000, 2))] = b"<html>sorry</html>"
    assert run(server, tmp_path / "b")["error"] == 1
    assert not (tmp_path / "b" / chirps.filename((2000, 2))).exists()


# ---------------------------------------------------------------- table


def raw_month(raw, ym, value):
    name = chirps.filename(ym)
    write_tif(raw / name, np.full((2, 2), value), -74.0, -55.9)
    man = chirps.load_manifest(raw)
    man["files"][name] = chirps.record(ym, raw / name)
    chirps.save_manifest(raw, man)


def test_table_is_incremental_and_survives_without_raw_files(tmp_path):
    raw, out = tmp_path / "raw", tmp_path / "rain"
    raw.mkdir()
    raw_month(raw, (2000, 1), 10.0)
    raw_month(raw, (2000, 3), 30.0)
    assert rt.build(raw, out) == {"built": 2, "kept": 0}
    assert rt.build(raw, out) == {"built": 0, "kept": 2}
    for f in raw.glob("*.tif"):
        f.unlink()
    raw_month(raw, (2000, 4), 40.0)
    man = chirps.load_manifest(raw)
    man["files"] = {chirps.filename((2000, 4)): man["files"][chirps.filename((2000, 4))]}
    chirps.save_manifest(raw, man)
    assert rt.build(raw, out) == {"built": 1, "kept": 0}
    t = rt.load(out)
    assert t.start == (2000, 1) and t.values.shape == (4, rt.NROWS * rt.NCOLS)
    np.testing.assert_allclose(t.values[:, 0], [10.0, np.nan, 30.0, 40.0])  # February is missing


def test_build_rejects_a_file_that_does_not_match_the_manifest(tmp_path):
    raw = tmp_path / "raw"
    raw.mkdir()
    raw_month(raw, (2000, 1), 10.0)
    write_tif(raw / chirps.filename((2000, 1)), np.full((2, 2), 11.0), -74.0, -55.9)
    with pytest.raises(ValueError, match="sha256"):
        rt.build(raw, tmp_path / "rain")
