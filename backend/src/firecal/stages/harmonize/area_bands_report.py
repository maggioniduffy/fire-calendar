"""Markdown report of SA8.3 (`reports/08/SA8.3.md`)."""

from datetime import date

from firecal.stages.harmonize.area_bands import (
    BOOT_LEVEL,
    CONTROL_TOL,
    DIRECTIONS,
    KINDS,
    METHODS,
    MIN_GOOD_YEARS,
    MIN_GROUP_COVERAGE,
    N_BOOT,
    PERIODS,
    POOLED_RANGE,
    SEED,
    Result,
    adopted,
)
from firecal.stages.harmonize.evaluate import PAIRS

WORST = 5
DIRECTION_NAMES = {
    "modis_to_viirs": f"{PAIRS['modis_to_viirs'].label}, VIIRS-eq (primary)",
    "viirs_to_modis": f"{PAIRS['viirs_to_modis'].label}, MODIS-eq",
}


def _pct(x: float) -> str:
    return "-" if x != x else f"{100 * x:.1f} %"


def _table(head: list[str], rows: list[list]) -> list[str]:
    lines = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    return lines + ["| " + " | ".join(str(c) for c in r) + " |" for r in rows] + [""]


def _pick(df, direction, kind, period, method=None):
    sel = (df["direction"] == direction) & (df["kind"] == kind) & (df["period"] == period)
    if method is not None:
        sel &= df["method"] == method
    return df[sel]


def _tercile(df, direction, kind, period, method, i):
    g = _pick(df, direction, kind, period, method)
    return g[g["tercile"] == i].iloc[0]


def _groups():
    return [(d, k, p) for d in DIRECTIONS for k in KINDS for p in PERIODS]


def build_report(res: Result, run_date: date) -> str:
    out = [
        "# SA8.3: coverage of the 80 % bands of provinces and departments",
        "",
        f"Run {run_date.isoformat()} with `firecal harmonize area-bands`. Source: FIRMS MODIS (Terra + Aqua) "
        "and VIIRS S-NPP hot spots on the 0.1 degree grid (default filter, no near-real-time rows); test "
        "period 2012-02 to 2025-12. Boundaries: geoBoundaries (province assignment as published).",
        "",
        "## Design (fixed in `plan/08-backlog.md` before the run)",
        "",
        "- Leave-one-year-out 2012-2025 with a 6-month gap. Factors, `k` and bounds come only from the "
        "training months of each fold. Area predictions apply the fold's block factors to the area's source "
        "counts by day/night; observed = target detections in the area's cells.",
        "- A: the published band (block bounds scaled by the area's share of the block estimate, summed over "
        "blocks). B: conformal bounds fitted on areas of the same kind (inner leave-one-year-out, the bins "
        "and additive rule of `intervals.py`; no new parameters).",
        "- Scored rows: area-months or area-years with a source count above zero.",
        f"- Pooled coverage interval: {round(100 * BOOT_LEVEL)} % percentile interval from resampling whole "
        f"test years {N_BOOT:,} times (seed {SEED}).",
        "- Width: sum of widths / sum of predictions (as in `reports/02`); the mean of width / prediction "
        "over rows with a prediction above zero is also given.",
        "- Terciles of the predicted count are cut within each direction, kind and period.",
        f"- Pass rule per kind x period x direction: pooled coverage in {round(100 * POOLED_RANGE[0])}-"
        f"{round(100 * POOLED_RANGE[1])} %, at least {round(100 * MIN_GROUP_COVERAGE)} % in "
        f"{MIN_GOOD_YEARS} of the 14 years, and at least {round(100 * MIN_GROUP_COVERAGE)} % in every "
        "tercile. The simplest method that passes is adopted.",
        "",
        "## Control",
        "",
        "Block-level (2.5 degree) conformal coverage recomputed in this run against "
        f"`reports/02/baselines.md`; tolerance {round(100 * CONTROL_TOL)} point.",
        "",
    ]
    out += _table(
        ["Direction", "Level", "Rows", "Published", "This run", "Within tolerance"],
        [
            [
                DIRECTION_NAMES[r["direction"]],
                f"block-{r['period']}",
                res.control_n.get((r["direction"], r["period"]), 0),
                _pct(r["reference"]),
                _pct(r["measured"]),
                "yes" if r["ok"] else "NO",
            ]
            for r in res.control
        ],
    )
    if not res.valid:
        out += ["**The run is INVALID: the control is off. No area result is reported.**", ""]
        return "\n".join(out)

    s = res.scores
    out += ["## Areas", ""]
    out += _table(
        ["Kind", "Evaluated", "Left out"],
        [[k, int((res.areas.kinds == k).sum()), sum(e["kind"] == k for e in res.excluded)] for k in KINDS],
    )
    reasons = sorted({(e["kind"], e["reason"]) for e in res.excluded})
    out += _table(
        ["Kind", "Reason left out", "Areas"],
        [[k, r, sum(e["kind"] == k and e["reason"] == r for e in res.excluded)] for k, r in reasons],
    )
    out += [f"Cells with at least one detection used: {res.n_cells}.", ""]

    out += ["## Verdict", ""]
    verdict = []
    for d, k, p in _groups():
        g = _pick(s.summary, d, k, p)
        ok = {r["method"]: bool(r["passes"]) for _, r in g.iterrows()}
        cells = [f"{_pct(r['coverage'])} (n={r['n']})" for _, r in g.sort_values("method").iterrows()]
        chosen = adopted(ok)
        verdict.append(
            [DIRECTION_NAMES[d], k, p]
            + cells
            + ["pass" if ok.get(m) else "fail" for m in METHODS]
            + [chosen or "none: stays unverified"]
        )
    out += _table(
        ["Direction", "Kind", "Period", "A coverage", "B coverage", "A rule", "B rule", "Adopted"], verdict
    )
    failed = [v for v in verdict if v[-1].startswith("none")]
    out += [
        f"{len(verdict) - len(failed)} of {len(verdict)} groups have a method that passes."
        + (
            ' Where none passes, the band stays "unverified" for that kind, period and direction.'
            if failed
            else ""
        ),
        "A pass is on the pooled rows of a kind: single areas can be far below (see the worst areas). "
        "Nothing on the site changes with this report.",
        "",
        "## Pooled scores",
        "",
    ]
    out += _table(
        ["Direction", "Kind", "Period", "Method", "Rows", "Areas", "Coverage", "95 % interval",
         "Width (sum)", "Width (mean)", f"Years >= {round(100 * MIN_GROUP_COVERAGE)} %", "Lowest tercile"],
        [
            [
                DIRECTION_NAMES[r["direction"]], r["kind"], r["period"], r["method"], r["n"], r["areas"],
                _pct(r["coverage"]), f"{_pct(r['ci_lo'])} to {_pct(r['ci_hi'])}", f"{r['rel_width']:.2f}",
                f"{r['mean_rel_width']:.2f}", f"{r['good_years']} of {r['years']}", _pct(r["min_tercile"]),
            ]
            for _, r in s.summary.sort_values(["direction", "kind", "period", "method"]).iterrows()
        ],
    )  # fmt: skip

    out += [
        "## Coverage per test year",
        "",
        "Each cell: coverage (scored rows). 2012 starts in February.",
        "",
    ]
    for d in DIRECTIONS:
        cols = [(k, p, m) for k in KINDS for p in PERIODS for m in METHODS]
        table = []
        for y in sorted(s.by_year.loc[s.by_year["direction"] == d, "year"].unique()):
            row = [y]
            for k, p, m in cols:
                g = _pick(s.by_year, d, k, p, m)
                g = g[g["year"] == y]
                row.append(f"{_pct(g['coverage'].iloc[0])} ({g['n'].iloc[0]})" if len(g) else "-")
            table.append(row)
        out += [f"### {DIRECTION_NAMES[d]}", ""]
        out += _table(["Year"] + [f"{k} {p} {m}" for k, p, m in cols], table)

    out += ["## Coverage per tercile of the predicted count", ""]
    out += _table(
        ["Direction", "Kind", "Period", "Tercile", "Predicted range", "Rows", "A coverage", "B coverage"],
        [
            [
                DIRECTION_NAMES[d], k, p, t, f"{a['pred_min']:.1f} to {a['pred_max']:.1f}", a["n"],
                _pct(a["coverage"]), _pct(b["coverage"]),
            ]
            for d, k, p in _groups()
            for t in (1, 2, 3)
            for a, b in [
                tuple(_tercile(s.by_tercile, d, k, p, m, t) for m in METHODS)
            ]
        ],
    )  # fmt: skip

    out += [
        "## Areas with the worst coverage",
        "",
        f"The {WORST} lowest of each group (n = scored rows of the area; a small n makes the figure noisy, "
        f"at most 14 for years). The last column counts the areas below {round(100 * MIN_GROUP_COVERAGE)} %.",
        "",
    ]
    table = []
    for d, k, p in _groups():
        for m in METHODS:
            g = _pick(s.by_area, d, k, p, m).sort_values(
                ["coverage", "n", "area"], ascending=[True, False, True]
            )
            names = "; ".join(
                f"{res.areas.ids[int(r['area'])]} {_pct(r['coverage'])} (n={int(r['n'])})"
                for _, r in g.head(WORST).iterrows()
            )
            below = int((g["coverage"] < MIN_GROUP_COVERAGE - 1e-12).sum())
            table.append([DIRECTION_NAMES[d], k, p, m, names, f"{below} of {len(g)}"])
    out += _table(["Direction", "Kind", "Period", "Method", "Lowest areas", "Below 70 %"], table)

    out += [
        "## Limits",
        "",
        "- Coverage measured on 2012-2025 does not prove coverage on 2000-2011, where no S-NPP exists "
        "and the bands of VIIRS-eq are actually shown. The site must say so.",
        "- 2000-2002 VIIRS-eq uses the Terra-only factor (no Aqua); that route is not evaluated here.",
        "- Rows without a source count are not scored: there the band is [0, 0] even if the target sensor "
        "detects something.",
        "- Block-year calibration (A and B) reuses `intervals.py`: inner training years cut by the gap enter "
        "as partial-year totals.",
        "- Areas of one year are not independent; the interval resamples only 14 years.",
        "",
    ]
    return "\n".join(out)
