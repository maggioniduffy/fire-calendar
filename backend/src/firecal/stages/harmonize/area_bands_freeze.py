"""SA8.3b: freeze the area bands the site shows, once, next to the frozen calibration.

Department bounds are method B of SA8.3 (`area_bands.area_residuals` + the conformal fit of `intervals`),
fitted on the out-of-fold residuals of all 2012-2025 months with the `k` of the frozen calibration. The
per-area coverage that decides "verified" is the leave-one-year-out score of SA8.3, recomputed here by
`area_bands.assemble`. The app only reads the file (`calendar.validated`).
"""

import datetime as dt
import hashlib
import json
from collections.abc import Callable
from pathlib import Path

import numpy as np

from firecal.stages.calendar.area import PolygonArea, area_km2
from firecal.stages.calendar.service import cell_centers_in
from firecal.stages.calendar.validated import bands_path, cells_fingerprint
from firecal.stages.harmonize import area_bands as ab
from firecal.stages.harmonize.evaluate import NOMINAL, PAIRS, pair_data
from firecal.stages.harmonize.intervals import conformal_from_residuals
from firecal.stages.harmonize.scale_factor import fit_factors
from firecal.stages.harmonize.series import Calibration, _binned_to_dict, load_frozen, verified_frozen_sha

# Method each kind is shown with (plan/08-backlog.md, SA8.3b).
SHOWN_METHOD = {"province": "A", "department": "B"}
FACTOR_TOL = 1e-7


def department_bounds(
    cube: ab.Cube, cells: ab.Cells, areas: ab.Areas, direction: str, cal: Calibration
) -> dict:
    """{period: BinnedConformal} of method B on every overlap month, with the frozen calibration's `k`."""
    pair = PAIRS[direction]
    d = pair_data(cube, pair)
    frozen = cal.pairs[direction]
    train = np.ones(len(d.ym), dtype=bool)
    refit = np.round(fit_factors(d.src, d.tgt, d.month_idx, train, frozen.k).f, 8)
    if not np.array_equal(cube.blocks, cal.blocks) or np.abs(refit - frozen.f).max() > FACTOR_TOL:
        raise ValueError(f"the counts do not reproduce the frozen calibration {cal.version} ({direction})")
    sel = np.searchsorted(cube.ym, d.ym)
    n_blocks = len(cube.blocks)
    idx = np.flatnonzero(areas.kinds == "department")
    member = areas.member[idx]
    s = ab.area_block_sum(cells.total(pair.src)[sel], member, cells.block, n_blocks)
    obs = ab.area_block_sum(cells.total(pair.tgt)[sel], member, cells.block, n_blocks).sum(axis=(2, 3))
    res = ab.area_residuals(d.src, d.tgt, d.dates, d.month_idx, train, frozen.k, s, obs)
    out = conformal_from_residuals(res, np.zeros((1, 1)))
    return {"month": out.calib_month, "year": out.calib_year}


def build_payload(
    cube: ab.Cube,
    cells: ab.Cells,
    areas: ab.Areas,
    defs,
    cal: Calibration,
    result: ab.Result,
    provenance: dict,
    created: dt.date,
) -> dict:
    """The file's content. `defs` are the `AreaDef`s; `result` is `area_bands.assemble` of the same data."""
    if not result.valid:
        raise ValueError("the SA8.3 control failed: nothing is frozen")
    by_id = {a.id: a for a in defs}
    summary, by_area = result.scores.summary, result.scores.by_area
    group_passes: dict = {}
    coverage: dict[str, dict] = {i: {d: {} for d in ab.DIRECTIONS} for i in areas.ids}
    for kind, method in SHOWN_METHOD.items():
        for direction in ab.DIRECTIONS:
            for period in ab.PERIODS:
                key = dict(direction=direction, kind=kind, period=period, method=method)
                sel = np.logical_and.reduce([summary[k] == v for k, v in key.items()])
                group = group_passes.setdefault(kind, {}).setdefault(direction, {})
                group[period] = bool(summary.loc[sel, "passes"].iloc[0])
                got = by_area[np.logical_and.reduce([by_area[k] == v for k, v in key.items()])]
                values = dict(zip(got["area"].astype(int), got["coverage"], strict=True))
                for i, area_id in enumerate(areas.ids):
                    if areas.kinds[i] == kind:
                        coverage[area_id][direction][period] = (
                            round(float(values[i]), 6) if i in values else None
                        )
    entries, seen, sizes = {}, {}, []
    for i, area_id in enumerate(areas.ids):
        area = PolygonArea(geojson=by_id[area_id].geojson)
        sha = cells_fingerprint(*cell_centers_in(area))
        if sha in seen:
            raise ValueError(f"{area_id} and {seen[sha]} have the same cells: they cannot be told apart")
        seen[sha] = area_id
        kind = str(areas.kinds[i])
        if kind == "department":
            sizes.append(area_km2(area))
        entries[area_id] = {"kind": kind, "cells_sha256": sha, "coverage": coverage[area_id]}
    bounds = {
        direction: {
            p: _binned_to_dict(b) for p, b in department_bounds(cube, cells, areas, direction, cal).items()
        }
        for direction in ab.DIRECTIONS
    }
    d = pair_data(cube, PAIRS["modis_to_viirs"])
    ym = lambda v: f"{int(v) // 12:04d}-{int(v) % 12 + 1:02d}"  # noqa: E731
    return {
        "calibration_version": cal.version,
        "created": created.isoformat(),
        "period": {"start": ym(d.ym[0]), "end": ym(d.ym[-1])},
        "nominal_coverage": NOMINAL,
        "min_area_coverage": ab.MIN_GROUP_COVERAGE,
        "median_department_km2": round(float(np.median(sizes)), 1),
        "provenance": provenance
        | {
            "method": "SA8.3 (reports/08/SA8.3.md): departments B, provinces A; leave-one-year-out 2012-2025",
            "k": {direction: cal.pairs[direction].k for direction in ab.DIRECTIONS},
        },
        "group_passes": group_passes,
        "department_bounds": bounds,
        "areas": entries,
    }


def write_frozen(payload: dict, root: Path | None = None) -> Path:
    """Write the file and its `.sha256` sidecar; an existing version is never overwritten."""
    path = bands_path(payload["calibration_version"], root)
    sidecar = path.with_name(path.name + ".sha256")
    for p in (path, sidecar):
        if p.exists():
            raise FileExistsError(f"{p} already exists; frozen files are not overwritten")
    data = (json.dumps(payload, separators=(",", ":"), ensure_ascii=False, allow_nan=False) + "\n").encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    sidecar.write_text(f"{hashlib.sha256(data).hexdigest()}  {path.name}\n", encoding="utf-8")
    return path


def run_freeze(version: str, log: Callable[[str], None] = print, root: Path | None = None) -> Path:
    """Build from `data/` and write the file of calibration `version`."""
    from firecal.stages.harmonize.regions import build_cube, build_monthly_region_table
    from firecal.stages.publish import boundaries as bnd
    from firecal.stages.publish.areas import build_areas

    if bands_path(version, root).exists():
        raise FileExistsError(f"{bands_path(version, root)} already exists")
    broot = bnd.boundaries_dir()
    levels = bnd.read_manifest(broot)["levels"]
    built = build_areas(broot / levels["ADM1"]["file"], broot / levels["ADM2"]["file"])
    cube = build_cube(build_monthly_region_table())
    cells = ab.build_cells(cube)
    areas, excluded = ab.membership(built.areas, cells)
    log(f"{len(areas.ids)} areas ({len(excluded)} left out), {len(cells.lat)} cells")
    result = ab.assemble(cube, cells, areas, excluded)
    for r in result.control:
        log(f"control {r['direction']} {r['period']}: {r['measured']:.4f} (ref {r['reference']})")
    cal = load_frozen(version)
    provenance = {
        "source": "NASA FIRMS MODIS (Terra+Aqua) and VIIRS S-NPP hot spots, 0.1 degree grid, no NRT rows",
        "boundaries": "geoBoundaries",
        "boundaries_sha256": {k: levels[k]["sha256"] for k in ("ADM1", "ADM2")},
        "calibration_sha256": verified_frozen_sha(version),
    }
    payload = build_payload(cube, cells, areas, built.areas, cal, result, provenance, dt.date.today())
    return write_frozen(payload, root)
