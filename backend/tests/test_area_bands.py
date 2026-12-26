"""SA8.3: coverage of the province / department bands. Synthetic data only."""

import numpy as np
import pandas as pd
import pytest

from firecal.stages.calendar.matrix import area_band
from firecal.stages.harmonize import area_bands as ab
from firecal.stages.harmonize.regions import SATELLITES, Cube, block_ids, ym_of
from firecal.stages.harmonize.validation import leave_one_year_out
from firecal.stages.publish.areas import AreaDef


def synthetic(seed=0, years=range(2012, 2022), n_blocks=12, cells_per_block=20, n_areas=60):
    """Exchangeable Poisson cells with one known factor; areas are random cell sets of two kinds."""
    rng = np.random.default_rng(seed)
    ym = np.arange(ym_of(years[0], 1), ym_of(years[-1], 12) + 1)
    n_cells = n_blocks * cells_per_block
    cell_block = np.repeat(np.arange(n_blocks), cells_per_block)
    mu = np.exp(rng.normal(0.0, 1.5, size=(len(ym), n_cells, 1))) * np.array([1.0, 0.5])
    modis = rng.poisson(mu).astype(float)
    snpp = rng.poisson(mu * np.array([3.0, 2.0])).astype(float)
    data = {s: np.zeros_like(modis) for s in SATELLITES}
    data["terra"], data["snpp"] = modis, snpp
    cells = ab.Cells(ym, np.zeros(n_cells), np.zeros(n_cells), cell_block, data)
    block = {}
    for s, x in data.items():
        out = np.zeros((len(ym), n_blocks, 2))
        for b in range(n_blocks):
            out[:, b] = x[:, cell_block == b].sum(axis=1)
        block[s] = out
    cube = Cube(ym, np.arange(n_blocks), block, {s: np.ones(len(ym), dtype=bool) for s in SATELLITES})
    member = np.zeros((n_areas, n_cells), dtype=bool)
    for a in range(n_areas):
        member[a, rng.choice(n_cells, size=int(rng.integers(3, 40)), replace=False)] = True
    kinds = np.array(["province" if a % 2 else "department" for a in range(n_areas)])
    ids = [f"a{a}" for a in range(n_areas)]
    return cube, cells, ab.Areas(ids, ids, kinds, member)


def test_area_block_sum_matches_direct_sum():
    cube, cells, areas = synthetic(years=range(2012, 2014), n_areas=5)
    x = cells.data["terra"]
    s = ab.area_block_sum(x, areas.member, cells.block, len(cube.blocks))
    assert s.shape == (len(cells.ym), 5, len(cube.blocks), 2)
    for a in range(5):
        for b in (0, 7):
            sel = areas.member[a] & (cells.block == b)
            np.testing.assert_allclose(s[:, a, b], x[:, sel].sum(axis=1))


def test_method_a_equals_matrix_area_band():
    rng = np.random.default_rng(1)
    lat = np.array([-31.05, -31.15, -31.05, -34.05, -34.15])
    lon = np.array([-64.05, -64.15, -59.05, -64.05, -64.15])
    block = block_ids(lat, lon, 2.5)
    blocks = np.unique(block)
    cell_block = np.searchsorted(blocks, block)
    months = [(2015, m) for m in range(1, 13)]
    cell_pred = rng.gamma(1.0, 5.0, size=(12, 5))
    cell_pred[3] = 0.0
    other = rng.gamma(1.0, 5.0, size=(12, len(blocks)))  # block counts outside the area
    other[3] = 0.0
    member = np.array([[True, True, False, True, False], [False, False, True, False, False]])
    abp = ab.area_block_sum(cell_pred[:, :, None], member, cell_block, len(blocks))[..., 0]
    bp = other + np.stack([cell_pred[:, cell_block == b].sum(axis=1) for b in range(len(blocks))], axis=1)
    lo_b, hi_b = bp * 0.7, bp * 1.4
    lo_y, hi_y = bp.sum(axis=0) * 0.8, bp.sum(axis=0) * 1.2
    lo, hi = ab.bounds_a(abp, bp, lo_b, hi_b)
    ylo, yhi = ab.bounds_a(abp.sum(axis=0)[None], bp.sum(axis=0)[None], lo_y[None], hi_y[None])

    def bands(year_only):
        rows = []
        for i, b in enumerate(blocks):
            if year_only:
                rows.append((2015, 0, b, bp[:, i].sum(), lo_y[i], hi_y[i]))
            else:
                rows += [(y, m, b, bp[t, i], lo_b[t, i], hi_b[t, i]) for t, (y, m) in enumerate(months)]
        df = pd.DataFrame(rows, columns=["year", "month", "block", "estimate", "lo", "hi"])
        return df.assign(target="viirs_eq", nominal=0.8)

    for a in range(2):
        rows = pd.DataFrame(
            [
                (y, m, lat[c], lon[c], cell_pred[t, c], True)
                for t, (y, m) in enumerate(months)
                for c in np.flatnonzero(member[a])
            ],
            columns=["year", "month", "cell_lat", "cell_lon", "viirs_eq", "viirs_eq_estimated"],
        )
        ref = area_band(rows, bands(False), bands(True), "viirs_eq")
        np.testing.assert_allclose(lo[:, a], ref["month"].sort_values("month")["lo"].to_numpy(float))
        np.testing.assert_allclose(hi[:, a], ref["month"].sort_values("month")["hi"].to_numpy(float))
        np.testing.assert_allclose(ylo[:, a], ref["year"]["lo"].to_numpy(float))
        np.testing.assert_allclose(yhi[:, a], ref["year"]["hi"].to_numpy(float))


def test_b_calibration_uses_no_test_or_gap_month():
    cube, cells, areas = synthetic(years=range(2012, 2017))
    s = ab.area_block_sum(cells.total(("terra",)), areas.member, cells.block, len(cube.blocks))
    tgt = ab.area_block_sum(cells.total(("snpp",)), areas.member, cells.block, len(cube.blocks))
    tgt = tgt.sum(axis=(2, 3))
    bsrc, btgt = cube.data["terra"], cube.data["snpp"]
    for fold in leave_one_year_out(cube.dates, 6):
        args = (cube.dates, cube.month_idx, fold.train, 20.0)
        res = ab.area_residuals(bsrc, btgt, *args, s, tgt)
        assert res.used.any()
        assert not (res.used & ~fold.train).any()  # neither the test year nor the gap
        # Stronger: changing anything outside the training months changes nothing.
        out = ~fold.train
        b2, t2, s2, a2 = bsrc.copy(), btgt.copy(), s.copy(), tgt.copy()
        for x in (b2, t2, s2, a2):
            x[out] = x[out] * 7 + 3
        res2 = ab.area_residuals(b2, t2, *args, s2, a2)
        for name in ("pred_month", "obs_month", "pred_year", "obs_year"):
            np.testing.assert_array_equal(getattr(res, name), getattr(res2, name))


@pytest.mark.parametrize("method", ["A", "B"])
def test_bounds_of_a_fold_ignore_test_and_gap_targets(method):
    cube, cells, areas = synthetic(years=range(2012, 2017))
    base, _ = ab.evaluate_direction(cube, cells, areas, "modis_to_viirs")
    fold = next(f for f in leave_one_year_out(cube.dates, 6) if f.test_year == 2014)
    out = ~fold.train
    cube.data["snpp"][out] = cube.data["snpp"][out] * 5 + 2
    cells.data["snpp"][out] = cells.data["snpp"][out] * 5 + 2
    changed, _ = ab.evaluate_direction(cube, cells, areas, "modis_to_viirs")
    pick = lambda r: r[(r.method == method) & (r.year == 2014)].reset_index(drop=True)  # noqa: E731
    a, b = pick(base), pick(changed)
    assert len(a) and not np.array_equal(a.obs, b.obs)
    np.testing.assert_allclose(a[["pred", "lo", "hi"]], b[["pred", "lo", "hi"]])


def test_b_near_nominal_on_exchangeable_data():
    cube, cells, areas = synthetic()
    rows, _ = ab.evaluate_direction(cube, cells, areas, "modis_to_viirs")
    for (_, period), g in rows[rows.method == "B"].groupby(["kind", "period"]):
        cov = ab.covered(g).mean()
        assert 0.74 <= cov <= 0.87, (period, cov)


def test_rows_need_source_and_observed_is_area_cells():
    cube, cells, areas = synthetic(years=range(2012, 2015), n_areas=4)
    cells.data["terra"][:, areas.member[0]] = 0.0  # area 0 never has a source count
    cube.data["terra"] = ab.block_sum(cells.data["terra"], cells.block, len(cube.blocks))
    rows, _ = ab.evaluate_direction(cube, cells, areas, "modis_to_viirs")
    assert 0 not in set(rows.area)
    g = rows[(rows.method == "A") & (rows.period == "year") & (rows.area == 1) & (rows.year == 2013)]
    sel = cube.year == 2013
    assert g.obs.iloc[0] == cells.data["snpp"][sel][:, areas.member[1]].sum()


def test_membership_excludes_and_counts():
    def square(x0, y0, size):
        x1, y1 = x0 + size, y0 + size
        return {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}

    class G(AreaDef):
        @property
        def geojson(self):
            return self.geometry

    defs = [
        G("ok", "department", "ok", "p", square(-64.0, -31.0, 0.3)),
        # about 150 km2 but no cell centre inside
        G("thin", "department", "thin", "p",
          {"type": "Polygon", "coordinates": [[[-64.0, -31.04], [-62.0, -31.04], [-62.0, -31.03],
                                               [-64.0, -31.03], [-64.0, -31.04]]]}),
        G("tiny", "department", "tiny", "p", square(-64.0, -31.0, 0.02)),
    ]  # fmt: skip
    cells = ab.Cells(
        np.array([ym_of(2012, 2)]),
        np.array([-30.95, -20.05]),
        np.array([-63.95, -63.95]),
        np.array([0, 0]),
        {},
    )
    areas, excluded = ab.membership(defs, cells)
    assert areas.ids == ["ok"]
    assert areas.member.tolist() == [[True, False]]
    assert sorted(e["id"] for e in excluded) == ["thin", "tiny"]
    assert all(e["reason"] and e["kind"] == "department" for e in excluded)


def test_year_bootstrap_is_reproducible():
    cov, n = np.array([8, 5, 9, 7]), np.array([10, 10, 10, 10])
    a = ab.year_bootstrap(cov, n, seed=3)
    assert a == ab.year_bootstrap(cov, n, seed=3)
    assert a != ab.year_bootstrap(cov, n, seed=4, n_boot=50)
    assert 0.5 <= a[0] < cov.sum() / n.sum() < a[1] <= 0.9
    assert ab.year_bootstrap(np.array([8, 8]), np.array([10, 10])) == (0.8, 0.8)


def test_pass_rule_cases():
    years = [0.8] * 14
    terc = [0.8, 0.8, 0.8]
    assert ab.passes(0.80, years, terc)
    assert ab.passes(0.75, years, terc) and ab.passes(0.90, years, terc)
    assert not ab.passes(0.749, years, terc)
    assert not ab.passes(0.901, years, terc)
    assert ab.passes(0.80, [0.70] * 11 + [0.2] * 3, terc)
    assert not ab.passes(0.80, [0.8] * 10 + [0.699] * 4, terc)
    assert ab.passes(0.80, years, [0.70, 0.8, 0.9])
    assert not ab.passes(0.80, years, [0.699, 0.8, 0.9])
    assert not ab.passes(0.80, years, [0.8, 0.8, float("nan")])


def test_adopted_is_the_simplest_passing_method():
    assert ab.adopted({"A": True, "B": True}) == "A"
    assert ab.adopted({"A": False, "B": True}) == "B"
    assert ab.adopted({"A": False, "B": False}) is None


def test_control_requires_one_point():
    ok = dict(ab.CONTROL_REFERENCE)
    assert all(r["ok"] for r in ab.control_table(ok))
    ok[("modis_to_viirs", "month")] -= 0.011
    assert not all(r["ok"] for r in ab.control_table(ok))
    del ok[("viirs_to_modis", "year")]
    assert not all(r["ok"] for r in ab.control_table(ok))


def test_report_renders_and_marks_invalid_runs():
    from datetime import date

    from firecal.stages.harmonize.area_bands_report import build_report

    cube, cells, areas = synthetic(years=range(2012, 2015), n_areas=8)
    res = ab.assemble(cube, cells, areas, [{"id": "x", "kind": "department", "name": "x", "reason": "r"}])
    assert not res.valid  # synthetic block coverage is not the published one
    text = build_report(res, date(2026, 1, 1))
    assert "INVALID" in text and "## Verdict" not in text
    res.control = [dict(r, ok=True) for r in res.control]
    text = build_report(res, date(2026, 1, 1))
    for head in ("## Control", "## Verdict", "## Coverage per test year", "tercile", "2000-2011"):
        assert head in text
