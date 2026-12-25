"""SA8.4: season report on synthetic data (no network, no real data)."""

import shutil

import numpy as np
import pandas as pd
import pytest

from firecal.stages.harmonize import continuity as C
from firecal.stages.harmonize import series as S
from firecal.stages.harmonize.regions import build_cube, ym_of
from firecal.stages.season import core

BLOCKS = (10, 11, 12)
STARTS = {
    "terra": ym_of(2012, 1),
    "aqua": ym_of(2012, 1),
    "snpp": ym_of(2012, 1),
    "noaa20": ym_of(2018, 4),
    "noaa21": ym_of(2023, 3),
}
MULT = {"terra": 0.25, "aqua": 0.25, "snpp": 1.0, "noaa20": 0.5, "noaa21": 0.25}
LAST = ym_of(2026, 11)


def synth_status(partial=(), nrt=()):
    out = {}
    for sat, first in STARTS.items():
        for ym in range(first, LAST + 1):
            st = "partial" if (sat, ym) in partial else "complete"
            out[sat, ym] = (st, "nrt" if (sat, ym) in nrt else "country-sp")
    return out


def synth_table(drop_nrt=()):
    rows = []
    for sat, first in STARTS.items():
        for ym in range(first, LAST + 1):
            if (sat, ym) in drop_nrt:
                continue
            for bi, b in enumerate(BLOCKS):
                for dn in range(2):
                    base = (
                        200 * (1 + 0.5 * np.sin(2 * np.pi * (ym % 12) / 12)) * (1 + 0.2 * bi) * (1 + 0.3 * dn)
                    )
                    rows.append((b, ym, "DN"[dn], sat, base * MULT[sat]))
    return pd.DataFrame(rows, columns=["block", "ym", "daynight", "satellite", "count"])


def monthly_table(values: dict[int, float]) -> pd.DataFrame:
    """ym-indexed area table where every column equals the given value of its year."""
    idx = [ym_of(y, m) for y in values for m in range(1, 13)]
    v = [values[y // 12] for y in idx]
    return pd.DataFrame({c: v for c in (*core.SATS, *core.SCALES)}, index=idx)


# --------------------------------------------------------------------------- completeness and NRT


def test_incomplete_months_are_excluded_and_nrt_is_apart():
    status = synth_status(partial={("terra", ym_of(2026, 7))}, nrt={("terra", ym_of(2026, 11))})
    sets = core.season_month_sets(status, "terra", 2026)
    assert sets == {"sp": (8, 9, 10), "nrt": (11,), "excluded": (7,)}
    assert core.season_month_sets(status, "terra", 2027)["excluded"] == core.MONTHS  # no row: not complete


def test_past_years_need_every_month_of_the_set_complete():
    status = synth_status(partial={("snpp", ym_of(2024, 8))})
    years = core.past_years(status, "snpp", 2026, (7, 8))
    assert 2024 not in years and years[0] == 2012 and years[-1] == 2025
    assert 2024 in core.past_years(status, "snpp", 2026, (7,))
    assert core.past_years(status, "noaa20", 2026, (7,))[0] == 2018
    assert core.past_years(status, "noaa21", 2026, (7,)) == [2023, 2024, 2025]
    assert core.past_years(status, "snpp", 2026, ()) == []


def test_compare_ignores_the_excluded_month_in_value_and_past():
    values = {y: 10.0 for y in range(2012, 2026)} | {2026: 5.0}
    t = monthly_table(values)
    t.loc[ym_of(2026, 7), "snpp"] = 1000.0  # partial month, must not enter
    status = synth_status(partial={("snpp", ym_of(2026, 7))})
    c = core.compare(t, status, "snpp", core.season_month_sets(status, "snpp", 2026)["sp"])
    assert c["months"] == (8, 9, 10, 11)
    assert c["raw"]["value"] == 20.0 and c["raw"]["median"] == 40.0
    assert (c["raw"]["rank"], c["raw"]["n"], c["raw"]["sign"]) == (1, 15, -1)


# --------------------------------------------------------------------------- ranks and verdict


def test_ranks_with_ties():
    assert core.rank_low(1.0, [2, 3, 4]) == (1, 1, 4)
    assert core.rank_low(3.0, [1, 3, 3, 5]) == (2, 3, 5)
    assert core.rank_low(0.0, [0, 0]) == (1, 3, 3)
    assert core.rank_low(9.0, []) == (1, 1, 1)
    assert core.sign_vs_median(1.0, [1.0, 1.0]) == 0
    assert core.sign_vs_median(1.0, []) is None


def test_verdict_needs_every_sensor_to_agree():
    values = {y: 10.0 for y in range(2012, 2026)} | {2026: 5.0}
    t = monthly_table(values)
    status = synth_status()

    def verdict(table):
        return core.sensor_verdict({s: core.compare(table, status, s, core.MONTHS) for s in core.SATS})

    assert verdict(t) == "seen by every sensor"
    up = t.copy()
    up.loc[[ym_of(2026, m) for m in core.MONTHS], "aqua"] = 20.0
    assert verdict(up) == "not by every sensor (aqua)"
    assert verdict(monthly_table({y: 10.0 for y in values})) == "no low in the harmonized series"


# --------------------------------------------------------------------------- El Nino


def test_el_nino_selection_at_the_threshold():
    rows = []
    for year, vals in {
        2001: [0.5] * 4,
        2002: [0.49] * 4,
        2003: [0.2, 0.4, 0.6, 0.8],
        2004: [-1.0] * 4,
    }.items():
        rows += [(pd.Timestamp(year, m, 1), v) for m, v in zip(core.ONI_MONTHS, vals, strict=True)]
    rows += [(pd.Timestamp(2005, m, 1), 2.0) for m in (7, 8, 9)]  # October missing: not selected
    oni = pd.DataFrame(rows, columns=["date", "oni"])
    got = core.el_nino_years(oni, range(2001, 2006))
    assert list(got) == [2001, 2003]
    assert got[2001] == pytest.approx(0.5)


# --------------------------------------------------------------------------- frozen calibration


@pytest.fixture(scope="module")
def frozen(tmp_path_factory):
    cube = build_cube(synth_table(), {s: [y for y in range(ym_of(2026, 1), LAST + 1)] for s in STARTS})
    base = S.fit_calibration(cube, version="sf-test.1")
    later = build_cube(synth_table(), {s: range(ym_of(2026, 8), LAST + 1) for s in STARTS})
    ext = S.extend_calibration(base, later, "sf-test.2", "direct")
    d = tmp_path_factory.mktemp("cal")
    S.freeze_calibration(base, d)
    S.freeze_calibration(ext, d)
    return d


def test_frozen_calibration_sha_is_checked(frozen, tmp_path):
    assert S.load_frozen("sf-test.1", frozen).version == "sf-test.1"
    bad = tmp_path / "bad"
    shutil.copytree(frozen, bad)
    path = bad / "sf-test.2.json"
    path.write_bytes(path.read_bytes() + b" ")
    with pytest.raises(S.CalibrationIntegrityError):
        S.load_frozen("sf-test.2", bad)


def test_calibration_test_never_refits_and_keeps_nrt_apart(frozen, monkeypatch):
    base, ext = S.load_frozen("sf-test.1", frozen), S.load_frozen("sf-test.2", frozen)
    partial = {("terra", ym_of(2026, m)) for m in (5, 6, 7, 10)}
    nrt = {(s, ym_of(2026, 11)) for s in STARTS}
    status = synth_status(partial=partial, nrt=nrt)
    exclude = {s: [y for (x, y) in partial | nrt if x == s] for s in STARTS}
    cube_sp = build_cube(synth_table(drop_nrt=nrt), exclude)
    cube_nrt = build_cube(synth_table(), {s: [y for (x, y) in partial if x == s] for s in STARTS})
    before = S.calibration_to_dict(ext)

    def refit(*a, **k):
        raise AssertionError("the frozen calibration was refitted")

    for name in (
        "fit_factors",
        "select_k",
        "fit_binned",
        "fit_route",
        "fit_calibration",
        "extend_calibration",
    ):
        monkeypatch.setattr(S, name, refit)
    monkeypatch.setattr(C, "fit_route", refit)

    rows = core.calibration_test(cube_sp, cube_nrt, base, ext, status)
    by = {r["scope"]: r for r in rows if r["route"]}
    assert by["January-April"]["months"] == (1, 2, 3, 4)
    assert by["all months (standard processing)"]["months"] == (1, 2, 3, 4, 8, 9)
    assert by["July onwards (standard processing)"]["months"] == (8, 9)
    assert by["near-real time, apart"]["months"] == (11,)
    assert by["all months (standard processing)"]["bias"] == pytest.approx(0, abs=1e-6)
    assert S.calibration_to_dict(ext) == before
