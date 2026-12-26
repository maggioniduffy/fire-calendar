"""CHIRPS v3.0 monthly rainfall (SA8.5): download from the Climate Hazards Center and GeoTIFF reading.

Final product, `latam` GeoTIFF, 0.05 degree, monthly totals in mm (Funk et al. 2026, Sci Data 13, 718:
"total mm per time period"), CC BY 4.0, no login. The files carry no units or nodata tag; nodata is -9999.
A manifest (`data/raw/chirps3/manifest.json`) keeps url, size, sha256, retrieval time and the server's ETag of
every file. Downloads are idempotent, atomic and at most 4 at a time.
"""

import hashlib
import json
import os
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import UTC, date, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path

import httpx
import numpy as np
from PIL import Image

BASE_URL = "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/monthly/latam/tifs"
SOURCE = "CHIRPS v3.0 monthly, final product (Climate Hazards Center, UC Santa Barbara)"
LICENSE = "CC BY 4.0"
DOI = "10.15780/G2JQ0P"
INFO_URL = "https://www.chc.ucsb.edu/data/chirps3"
FIRST_YM = (1991, 1)
NODATA = -9999.0
MAX_WORKERS = 4
TIFF_MAGIC = (b"II*\x00", b"MM\x00*")
_SCALE_TAG, _TIEPOINT_TAG = 33550, 33922  # GeoTIFF ModelPixelScale and ModelTiepoint

YM = tuple[int, int]


def filename(ym: YM) -> str:
    return f"chirps-v3.0.{ym[0]:04d}.{ym[1]:02d}.tif"


def url(ym: YM) -> str:
    return f"{BASE_URL}/{filename(ym)}"


def months_between(start: YM, end: YM) -> list[YM]:
    i, j = start[0] * 12 + start[1] - 1, end[0] * 12 + end[1] - 1
    return [(k // 12, k % 12 + 1) for k in range(i, j + 1)]


def last_complete_month(today: date | None = None) -> YM:
    d = today or datetime.now(UTC).date()
    return (d.year, d.month - 1) if d.month > 1 else (d.year - 1, 12)


# ---------------------------------------------------------------- raster


@dataclass
class Raster:
    values: np.ndarray  # float32, row 0 is the north edge, NaN for nodata
    west: float
    north: float
    res: float


def read_raster(path: Path) -> Raster:
    with Image.open(path) as im:
        scale, tie = im.tag_v2.get(_SCALE_TAG), im.tag_v2.get(_TIEPOINT_TAG)
        if im.mode != "F" or scale is None or tie is None:
            raise ValueError(f"{path.name}: not a georeferenced float32 GeoTIFF")
        values = np.array(im, dtype=np.float32)
    res = round(float(scale[0]), 6)
    if round(float(scale[1]), 6) != res or any(tie[:3]):
        raise ValueError(f"{path.name}: unsupported georeferencing")
    values[(values == NODATA) | ~np.isfinite(values)] = np.nan
    if np.any(values < 0):
        raise ValueError(f"{path.name}: negative rainfall other than the nodata value")
    return Raster(values, round(float(tie[3]), 6), round(float(tie[4]), 6), res)


# ---------------------------------------------------------------- manifest


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def load_manifest(dest: Path) -> dict:
    p = dest / "manifest.json"
    return json.loads(p.read_text()) if p.exists() else {"files": {}}


def save_manifest(dest: Path, man: dict) -> None:
    p = dest / "manifest.json"
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(man, indent=1, sort_keys=True))
    os.replace(tmp, p)


def record(ym: YM, path: Path, etag: str | None = None, last_modified: str | None = None) -> dict:
    rec = {
        "url": url(ym),
        "size": path.stat().st_size,
        "sha256": sha256_file(path),
        "retrieved_at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    if etag:
        rec["etag"] = etag
    if last_modified:
        rec["last_modified"] = last_modified
    return rec


# ---------------------------------------------------------------- download


def _unchanged(rec: dict, headers: httpx.Headers) -> bool:
    length = headers.get("content-length")
    if length is None or int(length) != rec["size"]:
        return False
    etag = headers.get("etag")
    if rec.get("etag") and etag:
        return rec["etag"] == etag
    modified = headers.get("last-modified")
    if modified is None:
        return True
    return parsedate_to_datetime(modified) <= datetime.fromisoformat(rec["retrieved_at"])


def _request(fn: Callable[[], httpx.Response], retries: int, backoff: float, sleep) -> httpx.Response:
    """Retry transport errors, 429 and 5xx; returns the last response or raises RuntimeError."""
    last = ""
    for attempt in range(retries + 1):
        if attempt:
            sleep(backoff * 2 ** (attempt - 1))
        try:
            r = fn()
        except httpx.TransportError as e:
            last = type(e).__name__
            continue
        if r.status_code == 429 or r.status_code >= 500:
            last = f"HTTP {r.status_code}"
            continue
        return r
    raise RuntimeError(last)


def _get(client: httpx.Client, ym: YM, target: Path) -> Callable[[], httpx.Response]:
    """One GET attempt streamed to `target` through a .part file."""

    def attempt() -> httpx.Response:
        tmp = target.with_name(target.name + ".part")
        try:
            with client.stream("GET", url(ym)) as r:
                if r.status_code != 200:
                    return r
                with tmp.open("wb") as f:
                    for chunk in r.iter_bytes():
                        f.write(chunk)
                expected = r.headers.get("content-length")
                if expected is not None and int(expected) != tmp.stat().st_size:
                    raise httpx.TransportError("short read")
                with tmp.open("rb") as f:
                    if f.read(4) not in TIFF_MAGIC:
                        raise RuntimeError("not a TIFF file")
            os.replace(tmp, target)
            return r
        finally:
            tmp.unlink(missing_ok=True)

    return attempt


def download(
    months: list[YM],
    dest: Path,
    known: dict[str, dict] | None = None,
    workers: int = MAX_WORKERS,
    retries: int = 4,
    backoff: float = 2.0,
    sleep: Callable[[float], None] = time.sleep,
    log: Callable[[str], None] | None = None,
    client_factory: Callable[[], httpx.Client] | None = None,
) -> dict[str, int]:
    """Download the months that are missing or changed on the server.

    `known` maps file names to records of months already processed elsewhere (the 0.1 degree table),
    so that they are not fetched again when the raw files are gone. A month the server does not have is "not
    published", unless a later month is published: then it is an error (a hole in the series).
    """
    dest.mkdir(parents=True, exist_ok=True)
    man = load_manifest(dest)
    entries = man["files"]
    known = known or {}
    lock = threading.Lock()
    local = threading.local()

    def client() -> httpx.Client:
        if not hasattr(local, "c"):
            factory = client_factory or (
                lambda: httpx.Client(
                    follow_redirects=True,
                    timeout=httpx.Timeout(180, connect=20),
                    headers={"Accept-Encoding": "identity"},
                )
            )
            local.c = factory()
        return local.c

    def work(ym: YM) -> str:
        name = filename(ym)
        target = dest / name
        rec = entries.get(name)
        if not (rec and target.exists() and target.stat().st_size == rec["size"]):
            rec = known.get(name)
        head = _request(lambda: client().head(url(ym)), retries, backoff, sleep)
        if head.status_code == 404:
            return "not_published"
        if head.status_code != 200:
            raise RuntimeError(f"HTTP {head.status_code}")
        if rec and _unchanged(rec, head.headers):
            etag = head.headers.get("etag")
            if etag and name in entries and not entries[name].get("etag"):
                with lock:
                    entries[name]["etag"] = etag
            return "unchanged"
        r = _request(_get(client(), ym, target), retries, backoff, sleep)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        new = record(ym, target, r.headers.get("etag"), r.headers.get("last-modified"))
        with lock:
            entries[name] = new
            save_manifest(dest, man)
        return "downloaded"

    status: dict[YM, str] = {}
    with ThreadPoolExecutor(max(1, min(workers, MAX_WORKERS))) as ex:
        futs = {ex.submit(work, ym): ym for ym in months}
        for fut in as_completed(futs):
            ym = futs[fut]
            try:
                status[ym] = fut.result()
            except RuntimeError as e:
                status[ym] = "error"
                if log:
                    log(f"error {filename(ym)}: {e}")
    published = [ym for ym, s in status.items() if s in ("downloaded", "unchanged")]
    for ym, s in status.items():
        if s == "not_published" and published and ym < max(published):
            status[ym] = "error"
            if log:
                log(f"error {filename(ym)}: missing on the server but a later month is published")
    man["expected"] = len(months)
    save_manifest(dest, man)
    counts = {"downloaded": 0, "unchanged": 0, "not_published": 0, "error": 0}
    for s in status.values():
        counts[s] += 1
    return counts
