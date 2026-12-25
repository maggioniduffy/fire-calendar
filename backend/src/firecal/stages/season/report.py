"""SA8.4 report text (Markdown). Every number comes from `run.Result`."""

import calendar

import numpy as np

from firecal.io.enso import SOURCE as ONI_SOURCE
from firecal.stages.season import core
from firecal.stages.season.run import ARGENTINA, CORDOBA, Result

Y = core.SEASON_YEAR
SAT_NAMES = {"terra": "Terra", "aqua": "Aqua", "snpp": "S-NPP", "noaa20": "NOAA-20", "noaa21": "NOAA-21"}
SCALE_NAMES = {"viirs_eq": "VIIRS-eq", "modis_eq": "MODIS-eq"}
DETAIL = (CORDOBA, ARGENTINA)


def _n(x: float) -> str:
    return "n/a" if not np.isfinite(x) else f"{x:,.0f}"


def _pct(x: float, signed: bool = False) -> str:
    return "n/a" if not np.isfinite(x) else f"{100 * x:{'+' if signed else ''}.1f} %"


def _months(ms) -> str:
    return ", ".join(calendar.month_abbr[m] for m in ms) if ms else "none"


def _rank(c: dict) -> str:
    return f"{c['rank']}{'=' if c['ties'] > 1 else ''} of {c['n']}"


def _cell(c: dict) -> str:
    """value / median ratio, rank from the lowest."""
    ratio = "no ratio (median 0)" if not np.isfinite(c["ratio"]) else f"{c['ratio']:.2f}"
    return f"{ratio}; {_rank(c)}"


def _table(head: list[str], rows: list[list[str]]) -> list[str]:
    return ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + [
        "| " + " | ".join(r) + " |" for r in rows
    ]


def season_ranks(res: Result, area: str) -> list[dict]:
    """Harmonized totals of the season year against every earlier season from 2001."""
    out = []
    for name, months in core.SEASONS.items():
        for col in core.SCALES:
            s = res.monthly[area][col]
            past = [core.season_total(s, y, months) for y in range(core.FIRST_SEASON, Y)]
            value = core.season_total(s, Y, months)
            rank, ties, n = core.rank_low(value, past)
            med = float(np.median(past))
            out.append(
                {
                    "season": name,
                    "scale": col,
                    "value": value,
                    "median": med,
                    "ratio": value / med if med > 0 else np.nan,
                    "rank": rank,
                    "ties": ties,
                    "n": n,
                }
            )
    return out


def sensor_results(res: Result, area: str, which: str) -> dict[str, dict]:
    """Per satellite, the comparison on its complete standard-processing (`sp`) or NRT (`nrt`) months."""
    return {
        sat: core.compare(
            res.monthly[area], res.status, sat, core.season_month_sets(res.status, sat, Y)[which]
        )
        for sat in core.SATS
    }


def _section_ranks(res: Result) -> list[str]:
    rows = []
    for a, name in res.areas.items():
        r = season_ranks(res, a)
        rows.append([name] + [f"{_n(x['value'])} ({_cell(x)})" for x in r])
    head = ["Area"] + [f"{s} {SCALE_NAMES[c]}" for s in core.SEASONS for c in core.SCALES]
    n_low = {
        (s, c): sum(
            1 for a in res.areas if a != ARGENTINA and any(
                (x["season"], x["scale"], x["rank"], x["ties"]) == (s, c, 1, 1) for x in season_ranks(res, a)
            )
        )
        for s in core.SEASONS
        for c in core.SCALES
    }  # fmt: skip
    return [
        f"## 1. Season totals {Y} against 2001-{Y - 1} (description, not a test)",
        "",
        "Harmonized totals (hot spots); in brackets the ratio to the median of the earlier seasons and the "
        "rank from the lowest (`=`: tie). These totals were known before the design was written.",
        "",
        "Comparability limit: before Aqua (all of 2001 and July 2002) "
        "the published MODIS-eq holds Terra only, "
        "so those seasons are low in MODIS-eq against Terra + Aqua years. They are kept, as in the series.",
        "",
        *_table(head, rows),
        "",
        "Provinces (of 24) where 2026 is the strict lowest: "
        + "; ".join(f"{s} {SCALE_NAMES[c]} {n}" for (s, c), n in n_low.items())
        + ".",
        "",
    ]


def _section_sensors(res: Result) -> list[str]:
    status = res.status
    sets = {s: core.season_month_sets(status, s, Y) for s in core.SATS}
    past = {w: {s: core.past_years(status, s, Y, sets[s][w]) for s in core.SATS} for w in ("sp", "nrt")}
    L = [
        "## 2. Is the low real or an artefact? Each satellite against its own past",
        "",
        "Raw counts: 0.1 degree grid counts after the default filters, "
        "no scale factor. Months are July-November; "
        "only satellite-months that completeness marks complete enter, in 2026 and in the past (a past year "
        "counts only if all the months of the set are complete). Standard processing decides the verdict; "
        "near-real-time months are apart. Terra drifts from 2023 and Aqua from 2024 (cause unverified), and "
        "those years are part of their past.",
        "",
        *_table(
            [
                "Satellite",
                f"{Y} SP months",
                "Past years (n)",
                f"{Y} NRT months",
                "Past years (n)",
                "Excluded",
            ],
            [
                [
                    SAT_NAMES[s],
                    _months(sets[s]["sp"]),
                    f"{_span(past['sp'][s])}",
                    _months(sets[s]["nrt"]),
                    f"{_span(past['nrt'][s])}",
                    _months(sets[s]["excluded"]),
                ]
                for s in core.SATS
            ],
        ),
        "",
    ]
    for a in DETAIL:
        L += [f"### {res.areas[a]}", ""]
        rows = []
        for which in ("sp", "nrt"):
            for sat, c in sensor_results(res, a, which).items():
                if not c["months"]:
                    continue
                rows.append(
                    [
                        SAT_NAMES[sat],
                        f"{'SP' if which == 'sp' else 'NRT'} {_months(c['months'])}",
                        f"{_n(c['raw']['value'])} / {_n(c['raw']['median'])}",
                        _cell(c["raw"]),
                        _cell(c["viirs_eq"]),
                        _cell(c["modis_eq"]),
                    ]
                )
        head = [
            "Satellite",
            "Months",
            f"Raw {Y} / past median",
            "Raw ratio; rank",
            "VIIRS-eq, same months and years",
            "MODIS-eq, same months and years",
        ]
        L += _table(head, rows) + [""]
    L += [
        "### Verdict per area",
        "",
        "`seen by every sensor`: every satellite is below its own "
        "median and so is the harmonized series in both "
        "scales on the same months and years. A satellite named in "
        "brackets fails that test: its own count or "
        "the harmonized series on its months and years is not below "
        "the median. Cells show raw ratio to the past "
        "median and rank from the lowest. The test is not "
        "independent: where a month is observed, VIIRS-eq is "
        "S-NPP itself and MODIS-eq is Terra + Aqua themselves.",
        "",
    ]
    rows = []
    for a, name in res.areas.items():
        sp, nrt = sensor_results(res, a, "sp"), sensor_results(res, a, "nrt")
        rows.append(
            [name]
            + [_cell(sp[s]["raw"]) if sp[s]["months"] else "-" for s in core.SATS]
            + [core.sensor_verdict(sp), core.sensor_verdict(nrt)]
        )
    head = ["Area", *[SAT_NAMES[s] for s in core.SATS], "Verdict (SP months)", "NRT months, apart"]
    return L + _table(head, rows) + [""]


def _span(years: list[int]) -> str:
    if not years:
        return "none (0)"
    missing = sorted(set(range(years[0], years[-1] + 1)) - set(years))
    gap = f" without {', '.join(map(str, missing))}" if missing else ""
    return f"{years[0]}-{years[-1]}{gap} ({len(years)})"


def _section_test(res: Result) -> list[str]:
    rows = [
        [
            r["leg"],
            r["scope"],
            _months(r["months"]),
            _pct(r["bias"], signed=True),
            _pct(r["wape_bm"]),
            _pct(r["wape_by"]),
            f"{_pct(r['cov_bm'])} (n {r['n_bm']})",
            f"{_pct(r['cov_by'])} (n {r['n_by']})",
        ]
        for r in res.test
    ]
    head = [
        "Leg",
        "Scope",
        f"Months of {Y}",
        "Bias",
        "WAPE block-month",
        "WAPE block-sum",
        "80 % band coverage, block-month",
        "80 % band coverage, block-year on the sum",
    ]
    return [
        "## 3. Out-of-time test of the frozen calibration",
        "",
        "Frozen files, sha256 checked before use, never refitted: "
        + "; ".join(f"`{v}` {h}" for v, h in res.shas.items())
        + ".",
        "",
        f"Control: SA2.10 P9 recomputed with its own function gives {res.control:.1f} % "
        f"(published {core.CONTROL_COVERAGE} %). That figure is "
        "**block-year** coverage of NOAA-20 -> MODIS on the "
        "January-April sum; its block-month counterpart is the January-April row below. No pass threshold.",
        "",
        "The block-year column applies the band calibrated on "
        "12-month sums to a partial sum (as P9 did); its "
        "coverage on partial years is unverified. n counts rows with "
        "a source count above zero. Blocks are 2.5 "
        f"degrees; detections outside the calibration blocks are left out ({_n(res.dropped)} in the whole "
        "standard-processing record). Target MODIS 2026 is in the drift epoch (cause unverified).",
        "",
        *_table(head, rows),
        "",
    ]


def _section_enso(res: Result) -> list[str]:
    years = list(range(core.FIRST_SEASON, Y + 1))
    nino = core.el_nino_years(res.oni, years)
    others = [y for y in years if y not in nino and y != Y]
    every_month = [
        y
        for y in nino
        if all(core.oni_season(res.oni, y, (m,)) >= core.ONI_THRESHOLD - 1e-9 for m in core.ONI_MONTHS)
    ]
    L = [
        "## 4. El Niño context (descriptive; association, never cause)",
        "",
        f"Source: {ONI_SOURCE}. A year is listed when the mean of the "
        "four ONI values centred on July-October is "
        f"at or above +{core.ONI_THRESHOLD}. Requiring each of the four values instead would "
        + (
            "select the same years."
            if every_month == list(nino)
            else f"select only {', '.join(map(str, every_month))}."
        )
        + " No p-value and no cause: SA5.5 found no detectable association with n = 25 "
        "(`reports/05/SA5.5.md`). Totals below are harmonized hot spots.",
        "",
    ]
    for a in DETAIL:
        rows = []
        for y in years:
            tot = [
                core.season_total(res.monthly[a][c], y, m) for m in core.SEASONS.values() for c in core.SCALES
            ]
            label = f"**{y}**" if y in nino else str(y)
            oni = core.oni_season(res.oni, y)
            rows.append([label, f"{oni:+.2f}", "yes" if y in nino else "no", *map(_n, tot)])
        for name, group in (("median, listed years before 2026", [y for y in nino if y != Y]),
                            ("median, rest", others)):  # fmt: skip
            med = [
                float(np.median([core.season_total(res.monthly[a][c], y, m) for y in group]))
                for m in core.SEASONS.values()
                for c in core.SCALES
            ]
            rows.append([f"{name} (n {len(group)})", "", "", *map(_n, med)])
        head = ["Year", "ONI Jul-Oct", "At or above +0.5"]
        head += [f"{s} {SCALE_NAMES[c]}" for s in core.SEASONS for c in core.SCALES]
        L += [f"### {res.areas[a]}", "", *_table(head, rows), ""]
    for months_name, months in core.SEASONS.items():
        for col in core.SCALES:
            rows = []
            for a, name in res.areas.items():
                s = res.monthly[a][col]
                rest = [core.season_total(s, y, months) for y in others]
                rows.append(
                    [name, *[_n(core.season_total(s, y, months)) for y in nino],
                     f"{_n(float(np.median(rest)))} ({_n(min(rest))}-{_n(max(rest))})"]
                )  # fmt: skip
            head = ["Area", *map(str, nino), f"rest, median (range), n {len(others)}"]
            L += [
                f"### Listed years by province: {months_name} {SCALE_NAMES[col]}",
                "",
                *_table(head, rows),
                "",
            ]
    return L


def _section_burned(res: Result) -> list[str]:
    b = res.burned[res.burned.index >= core.FIRST_SEASON]
    rank, ties, n = core.rank_low(float(b.loc[Y]), b[b.index < Y].to_numpy())
    return [
        "## 5. Context: MCD64A1 burned area, Argentina, January-October",
        "",
        f"MCD64A1 C6.1 (LP DAAC), gridded to 0.1 degrees; file up to {res.burned_last_month}. {Y}: "
        f"**{_n(float(b.loc[Y]))} km2**, rank {rank}{'=' if ties > 1 else ''} from the lowest of {n} years "
        f"(2001-{Y}); median 2001-{Y - 1}: {_n(float(b[b.index < Y].median()))} km2.",
        "",
        "Limits: the window is January-October, not the July-October "
        "season, so it is not comparable with the "
        "tables above; it is not independent of the MODIS hot spots (the product uses MODIS observations, "
        "including active fires; unverified here); small fires are under-detected and recent months may be "
        "revised (both unverified here).",
        "",
        *_table(["Year", "km2 Jan-Oct"], [[str(y), _n(v)] for y, v in b.items()]),
        "",
    ]


def _summary(res: Result) -> list[str]:
    L = ["## Summary", ""]
    for a in DETAIL:
        ranks = season_ranks(res, a)
        L.append(
            f"- {res.areas[a]}: "
            + "; ".join(f"{x['season']} {SCALE_NAMES[x['scale']]} rank {_rank(x)}" for x in ranks)
            + f". Sensor test (SP months): {core.sensor_verdict(sensor_results(res, a, 'sp'))}."
        )
    verdicts = [core.sensor_verdict(sensor_results(res, a, "sp")) for a in res.areas if a != ARGENTINA]
    seen = sum(v.startswith("seen by every sensor") for v in verdicts)
    no_low = sum(v.startswith("no low") for v in verdicts)
    L.append(
        f"- Provinces (of {len(verdicts)}): seen by every sensor in {seen}, not by every sensor in "
        f"{len(verdicts) - seen - no_low}, no low in the harmonized series of those months in {no_low}."
    )
    for r in res.test:
        if r["route"]:
            L.append(
                f"- Frozen NOAA-20 -> MODIS, {r['scope']} ({_months(r['months'])}): bias "
                f"{_pct(r['bias'], True)}, block-month WAPE {_pct(r['wape_bm'])}, block-month coverage "
                f"{_pct(r['cov_bm'])}."
            )
    return L + [""]


def build_report(res: Result) -> str:
    flags = _table(
        ["Month", "MODIS-eq", "VIIRS source", "Provisional (NRT)", "NRT satellites", "Not complete"],
        [
            [
                f"{Y}-{r.month:02d}",
                "estimated" if r.modis_eq_estimated else "observed",
                r.viirs_source,
                "yes" if r.provisional else "no",
                r.nrt or "-",
                r.incomplete or "-",
            ]
            for r in res.flags.itertuples()
        ],
    )
    L = [
        f"# SA8.4: the {Y} fire season under El Niño (association, never cause)",
        "",
        "Generated by `firecal season report` on "
        f"{res.run_date.isoformat()}. All numbers come from code. Do not "
        "edit by hand. Design: `plan/08-backlog.md` (SA8.4), fixed before the run; the season totals of "
        "section 1 were already known, the tests were not. "
        "Retrospective, not an alert system. Not yet reviewed: "
        "nothing here goes to the site.",
        "",
        "Source: NASA FIRMS (MODIS Terra/Aqua, VIIRS 375 m "
        "S-NPP/NOAA-20/NOAA-21), country files 2000-11..2025-12 "
        "(standard processing), area API standard processing and "
        "near-real time for 2026; NOAA-21 is area API "
        "only, its clip to Argentina unverified, and it is used only "
        "in the raw comparison. Harmonized series "
        "with frozen scale factors. Period: 2000-11..2026-11. Counts are active-fire detections (hot spots), "
        "not fires or burned area.",
        "",
        "Areas: provinces from geoBoundaries (simplified, coarse; unverified against official limits), cells "
        "with centre inside; Argentina is every cell "
        f"({_pct(res.outside_provinces)} of the July-November VIIRS-eq falls in no province).",
        "",
        *_summary(res),
        f"## Months of {Y}: estimated and provisional",
        "",
        "2000-2011 VIIRS-eq is estimated from MODIS (S-NPP starts in 2012). October is only partly near-real "
        "time (Terra and Aqua standard processing), November entirely; December is in progress and not used.",
        "",
        *flags,
        "",
        *_section_ranks(res),
        *_section_sensors(res),
        *_section_test(res),
        *_section_enso(res),
        *_section_burned(res),
    ]
    return "\n".join(L).rstrip() + "\n"
