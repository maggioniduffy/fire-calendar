"""SA8.6 report text (Markdown). Every number comes from `run.Result`."""

import numpy as np

from firecal.stages.trends import core
from firecal.stages.trends.run import CHECK_YEARS, FPR_SIMS, PRIMARY_YEARS, AreaResult, Result

P0, P1 = int(PRIMARY_YEARS[0]), int(PRIMARY_YEARS[-1])
C0, C1 = int(CHECK_YEARS[0]), int(CHECK_YEARS[-1])


HANDFUL = 10


def _n(x: float) -> str:
    return "n/a" if not np.isfinite(x) else f"{x:,.0f}"


def _s(x: float) -> str:
    return "n/a" if not np.isfinite(x) else f"{x:+.1f}"


def _p(x: float) -> str:
    return "n/a" if not np.isfinite(x) else ("<0.0001" if x < 0.0001 else f"{x:.4f}")


def _sign(x: float) -> str:
    return "+" if x > 0 else "-" if x < 0 else "0"


def _detect(x: float) -> str:
    if np.isnan(x):
        return "no relative scale"
    return f"> {core.POWER_MAX}" if np.isinf(x) else f"{x:.0f}"


def _table(head: list[str], rows: list[list[str]]) -> list[str]:
    return ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + [
        "| " + " | ".join(r) + " |" for r in rows
    ]


def _main_table(res: Result) -> list[str]:
    head = [
        "Area",
        f"Median per year {P0}-{P1}",
        "Slope, % per decade",
        "95 % interval",
        "Lag-1 r / variance factor",
        "p",
        "p adjusted (BH)",
        f"Check {C0}-{C1}, % per decade (sign)",
        "Verdict",
    ]
    rows = []
    for a in res.areas:
        t, c = a.primary, a.check
        interval = "n/a" if not np.isfinite(t.lo_pct) else f"{_s(t.lo_pct)} to {_s(t.hi_pct)}"
        rows.append(
            [
                a.name,
                _n(t.median),
                _s(t.slope_pct),
                interval,
                f"{t.r1:+.2f} / {t.inflation:.2f}",
                _p(t.p),
                _p(a.adj_p),
                f"{_s(c.slope_pct)} ({_sign(c.slope)})",
                a.verdict,
            ]
        )
    return _table(head, rows)


def _summary(res: Result) -> list[str]:
    names: dict[str, list[str]] = {}
    for a in res.areas:
        names.setdefault(a.verdict, []).append(a.name)
    return [f"- {v} ({len(n)}): {', '.join(n)}." for v, n in names.items()]


def _notes(res: Result) -> list[str]:
    zero = [a.name for a in res.areas if a.primary.median == 0 or a.check.median == 0]
    undefined = [a.name for a in res.areas if not np.isfinite(a.adj_p)]
    opposite = [
        a.name
        for a in res.areas
        if a.verdict == "no trend detected" and np.sign(a.primary.slope) != np.sign(a.check.slope)
    ]
    handful = [f"{a.name} ({_n(a.primary.median)})" for a in res.areas if 0 < a.primary.median < HANDFUL]
    out = [
        f"Benjamini-Hochberg family: {res.family} of {len(res.areas)} areas"
        + (
            f"; outside it (constant series, test undefined): {', '.join(undefined)}."
            if undefined
            else " (no test is undefined)."
        ),
        "Areas with a median of 0 have no relative slope (no percentage, interval or power): "
        + (", ".join(zero) if zero else "none")
        + ".",
        f"Medians under {HANDFUL} hot spots per year, where a percentage says little (a reporting note, not "
        "a rule of the test): " + (", ".join(handful) if handful else "none") + ".",
        "The design says `inconclusive` when the sign differs; it is applied only where the primary series "
        "passes. Areas that do not pass and whose two slopes differ in sign (they would read `inconclusive` "
        "under the other reading): " + (", ".join(opposite) if opposite else "none") + ".",
    ]
    return [f"- {text}" for text in out]


def _power(res: Result) -> list[str]:
    rows = [
        [a.name, _n(a.primary.median), _detect(a.detectable), _detect(a.detectable_strict)] for a in res.areas
    ]
    return [
        "## Power: which change per decade could 20 years detect?",
        "",
        f"Smallest linear change, in % of the median per decade, that the test finds in {core.POWER:.0%} of "
        f"{core.POWER_SIMS:,} simulated series of {len(PRIMARY_YEARS)} years. Each series is the line plus "
        "the area's own detrended residuals drawn with replacement (same length and spread; no "
        "autocorrelation in the noise, so real power is probably lower where years are correlated; "
        "unverified). Grid step 1 %. The second column uses alpha = 0.05 / "
        f"{res.family}, the strictest Benjamini-Hochberg threshold; the threshold that applies to one area "
        "lies between the two. An increase was simulated; a decrease of more than about 100 % per decade "
        "cannot happen in counts over this period.",
        "",
        *_table(["Area", "Median per year", "alpha 0.05", "alpha 0.05 / family"], rows),
        "",
    ]


def _fpr(res: Result) -> list[str]:
    rows = [
        [
            "white noise" if phi == 0 else f"AR(1), phi = {phi}",
            f"{100 * with_:.1f} %",
            f"{100 * without:.1f} %",
        ]
        for phi, with_, without in res.fpr
    ]
    worst = max(r[1] for r in res.fpr)
    text = (
        f"Share of trend-free Gaussian series of {len(PRIMARY_YEARS)} years with p <= 0.05 "
        f"({FPR_SIMS:,} series per row); nominal 5 %."
    )
    if worst > 0.055:
        text += (
            f" **It reaches {100 * worst:.1f} %: with autocorrelated years the test rejects more often than "
            "stated, and the adjusted p-values are optimistic by an unmeasured amount.** "
            "Nothing was changed after seeing this."
        )
        if not any(a.adj_p <= core.ALPHA for a in res.areas):
            text += " No area passes here, so this does not create any `increase` or `decrease` verdict."
    return [
        "## False positive rate of the test",
        "",
        text,
        "",
        *_table(["Noise", "With the lag-1 inflation (used)", "Without it"], rows),
        "",
    ]


def _gaps(res: Result) -> list[str]:
    g = res.gaps
    head = [
        "Satellite",
        "Month",
        "Status",
        "Days with detections / reference median",
        "National count",
        f"Median of that calendar month {P0}-{P1}",
        "National MODIS total of the year",
    ]
    rows = [
        [
            r.satellite.capitalize(),
            r.month,
            r.status,
            f"{r.days} / {r.ref_days:.0f}",
            _n(r.count),
            _n(r.month_median),
            _n(r.year_total),
        ]
        for r in g.itertuples()
    ]
    missing = int((g["status"] == "missing").sum()) if len(g) else 0
    return [
        f"## Completeness of the primary series, {P0}-{P1}",
        "",
        f"{len(g)} of {2 * 12 * len(PRIMARY_YEARS)} Terra and Aqua satellite-months are not marked "
        f"complete ({missing} absent from the completeness table). `partial` means days with a detection "
        "below 90 % of the reference median for that calendar month: it can be an outage or a quiet month, "
        "and the table "
        "does not tell them apart (cause of each month unverified). Nothing is filled or dropped: the annual "
        "totals of those years hold what was detected, so a year with an outage is low by an unknown amount.",
        "",
        *(_table(head, rows) if rows else ["None."]),
        "",
    ]


def _totals(res: Result) -> list[str]:
    nat: AreaResult = res.areas[0]
    return [
        "## National annual totals, primary series",
        "",
        *_table(["Year", "MODIS Terra+Aqua hot spots"], [[str(y), _n(v)] for y, v in nat.totals.items()]),
        "",
    ]


def build_report(res: Result) -> str:
    L = [
        f"# SA8.6: yearly hot-spot trends, Argentina and its 24 provinces, {P0}-{P1}",
        "",
        f"Generated by `firecal trends report` on {res.run_date.isoformat()}. All numbers come from code. Do "
        "not edit by hand. Design: `plan/08-backlog.md` (SA8.6), fixed before the run. Retrospective, not an "
        "alert system. Not shown on the site until reviewed.",
        "",
        f"**Primary series**: observed MODIS Terra+Aqua, annual totals {P0}-{P1}, FIRMS country files "
        "(standard processing), 0.1 degree grid after the default filters (confidence >= 30, type 0), no "
        f"scale factor. **Check series**: VIIRS-equivalent, {C0}-{C1}, calibration {res.calibration}: "
        "observed S-NPP from 2012, **estimated from MODIS before**, so in 2003-2011 it is not independent "
        "of the primary. Areas: geoBoundaries provinces (simplified, coarse; unverified against official "
        "limits), cells with centre inside; Argentina is every cell. Source: NASA FIRMS.",
        "",
        "Method: Theil-Sen slope as % of the area's median per decade; 95 % interval from a moving-block "
        f"bootstrap of its residuals (blocks of {core.BLOCK} years, {core.DRAWS:,} draws, seed {core.SEED}); "
        "two-sided Mann-Kendall with tie and continuity corrections, variance multiplied by the AR(1) factor "
        "of the lag-1 autocorrelation of the detrended ranks when positive; Benjamini-Hochberg at 5 %. "
        "`increase` / `decrease` need the adjusted test and the same sign in the check. The interval is not "
        "part of the verdict and can disagree with the test.",
        "",
        "## Summary",
        "",
        *_summary(res),
        "",
        "## Results per area",
        "",
        *_main_table(res),
        "",
        *_notes(res),
        "",
        *_power(res),
        *_fpr(res),
        *_gaps(res),
        *_totals(res),
        "## Limits",
        "",
        "- Counts are active-fire detections (hot spots), not fires and not burned area.",
        "- A trend is a description of these years. No cause is claimed or tested; any link with climate, "
        "ENSO or land use would be association, never cause.",
        "- `no trend detected` is not `no change`: see the power table.",
        "- The years at both ends weigh: another period can give another slope and verdict.",
        f"- The high year 2020 is inside both series. The low years after {P1} are outside "
        f"the primary series ({P0}-{P1}) and {P1 + 1}-{C1} are inside the check ({C0}-{C1}). 2026 is in "
        "neither.",
        f"- The primary stops in {P1} to stay before the MODIS orbital drift (design; "
        "size and cause of the drift effect not examined here, unverified).",
        "- Departments are not tested: too few hot spots for a yearly test (design).",
    ]
    return "\n".join(L).rstrip() + "\n"
