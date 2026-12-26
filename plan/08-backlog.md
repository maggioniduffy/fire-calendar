# Phase 8 — Open audit findings, then additions

Status: active (started 2026-12-25) · Depends on: 7 · Refs: `docs/architecture.md`, `docs/validation.md`

Order: findings first (SA8.1, SA8.2), then the additions in the order of the backlog in `plan.md`. Opus plans,
reviews and verifies; Sonnet builds and tests; Haiku does long runs, research and large reads.

## Tasks

| ID | Task | Agent | Done when |
|---|---|---|---|
| SA8.1 | Dependency advisories: web lockfile and LightGBM | Sonnet | `pnpm audit` and `pip-audit` clean, or each remaining one listed with the reason; all suites green — **done 2026-12-25**: web clean (the `deck.gl` umbrella replaced by the three `@deck.gl/*` packages in use). Open: LightGBM CVE-2026-92786 has no fixed version; it needs a crafted model file and `pred_contrib`, and the code loads no model files |
| SA8.2 | Monthly refresh with a quality check before publishing (design below) | Sonnet | Unit tests per rule, a real run against the published site, workflow reviewed — **done 2026-12-25**; the workflow itself has not run yet with the check |
| SA8.3 | Validate the uncertainty bands per province and department | Haiku reads, Opus designs, Sonnet codes | Design fixed here before the run; `reports/08/SA8.3.md` — **validated 2026-12-25**: the published band holds for provinces (83–85 %) and fails for departments (34–48 %, nominal 80 %); method B passes in 3 of the 4 department groups. **SA8.3b done 2026-12-25**: 19 of 24 provinces and 449 of 489 departments validated on VIIRS-eq; departments have no monthly MODIS-eq band |
| SA8.4 | Report on the 2026 fire season under El Niño (association, never cause) | Haiku reads, Sonnet codes | Design fixed here before the run; `reports/08/SA8.4.md` — **done 2026-12-25**: lowest season of 2001–2026 in Argentina and Córdoba, seen by all five satellites; the frozen NOAA-20 → MODIS factor over-predicts August–September by 20.6 % (block-month coverage 71.0 %, nominal 80 %) |
| SA8.5 | Drought and rainfall per area | Haiku researches the source | Source, license and access verified before any code — **done 2026-12-25**: CHIRPS v3 (CC BY 4.0), monthly rainfall and SPI-3 per area; not compared with weather stations |
| SA8.6 | Compare areas, trends and province ranking | Sonnet | e2e; trend method fixed here first — **done 2026-12-25**: no trend detected, so the site shows none and says so; comparison and ranking only in the published version |
| SA8.7 | Burned area (MCD64A1) next to the hot spots | Haiku runs, Sonnet codes | e2e; source and period shown — **done 2026-12-25**: committed table to 2026-10; new months need `firecal burned append` with an Earthdata login |
| SA8.8 | Hot-spot CSV and shareable card in the published version | Sonnet | e2e in static mode — **done 2026-12-25** |
| SA8.9 | Compare tab (maps, months, years, ranking), panels that close completely, no empty page scroll | Opus | vitest + e2e at 1440 and 390 px — **done 2026-12-26** |

## SA8.2 design

**Schedule.** `deploy-demo` also runs on a monthly `schedule`. The manual trigger stays. Publishing happens only if
the check passes.

**Check.** `firecal publish check --new <dir> --published <url or dir>` compares the fresh export with what is online
and exits non-zero on any failure, printing one line per rule (also as a Markdown table for the job summary).
It reads only `manifest.json`, `areas.json` and the calendars of the provinces. It fails closed: a reference that
is missing, or that is not JSON (Pages may answer HTML with 200), is a failure, not a pass.

| Rule | Fails when |
|---|---|
| Period | the end month is earlier than the published one, or the start month changes |
| Calibration | `calibration_version` differs from the published one |
| Areas | a published area is missing |
| History | for a month at least 12 months before the published end, the national total (sum of provinces) of either scale differs by more than 1 %, or a province by more than 5 % and more than 20 hot spots; or, in any month, a published value is now missing |
| New months | a month after the published end has a national total of zero or no data, or above 3 times the maximum of that calendar month in the whole earlier series |
| Detections | the newest month of the series has no raw detections |
| Size | more than 20,000 files, or a file above 25 MB |

The thresholds are a priori choices, not fitted; they are constants in one place. A legitimate change (new calibration,
reprocessed history) is published by a manual run with an explicit `accept_changes` input, which reports the
failures but does not block; Size is never waived, nor an unreadable new export.

**Nothing new.** A scheduled run whose series ends where the published one does still publishes: standard processing
replaces provisional months.

## SA8.3 design (fixed 2026-12-25, before the run)

**Question.** Does the 80 % band shown for a province or department contain the observed count 80 % of the time?
Today the block band (2.5°) is scaled by the area's share of the block estimate and summed over blocks
(`calendar/matrix.py`, `area_band`). For a small share that ignores that relative noise grows as counts shrink, so
undercoverage in departments is expected.

- **Directions.** MODIS → VIIRS-eq (primary: it is where the site shows bands, 2000–2011) and S-NPP → MODIS-eq.
- **Folds.** Leave-one-year-out 2012–2025 with the 6-month gap. In each fold the factors, `k` and the bounds come only
  from the training set. Cell predictions use the block factor of the fold on the cell's source counts by day/night,
  as production does. Observed = target detections in the area's cells.
- **Areas.** The provinces and departments of `build_areas`; departments without a cell centre are left out and counted.
- **Methods, in order of simplicity.** A: the published one, unchanged. B: conformal bounds fitted directly on
  areas of the same kind (nested inner folds, the bins and additive rule of `intervals.py`, no new parameters).
- **Score.** Coverage and mean relative width for {province, department} × {month, year} × direction, on rows with a
  source count above zero; also per test year, per tercile of the predicted count, and per area. The interval of the
  pooled coverage comes from resampling whole test years (2,000 times), because areas in one year are not independent.
- **Pass rule**, per kind × period × direction: pooled coverage in 75–90 %, at least 70 % in 11 of the 14 years, and
  at least 70 % in every tercile. The simplest method that passes is adopted. If none passes, the band stays
  "unverified" and the report says so.
- **Control.** The block-level coverage recomputed in the same run must match `reports/02/baselines.md` (80.1 to
  80.7 %) within 1 point; otherwise the run is not valid.
- **Limit.** Coverage on 2012–2025 does not prove coverage on 2000–2011, where no S-NPP exists; the site must say so.

## SA8.4 design (fixed 2026-12-25; the season totals were already known, the test below was not)

Known before writing this: July–October and July–November 2026 are the lowest of 2001–2026 in both scales, in
Córdoba and in Argentina, with ONI from 1.80 (July) to 2.73 (October). So the ranking is description, not a test.

- **Is the low real or an artefact?** Compare the same months in raw counts of each satellite on its own (Terra, Aqua,
  S-NPP, NOAA-20, NOAA-21), only months that `completeness` marks complete, each against its own past. The low is
  "seen by every sensor" only if each one agrees in sign with the harmonized series.
- **Out-of-time test of the frozen calibration** (the first fire season after 2025). Months of 2026 with both sensors
  complete; predictions with `sf-2026.11.2`, never refitted. Report bias, WAPE and block-month coverage of the 80 %
  band, all months and July onwards apart, next to the January–April figure already published (72.1 %); correction after the
  run: that figure is block-year coverage, its block-month counterpart is 77.0 %). A month in
  near-real time is shown apart. No pass threshold: it is reported as it comes out.
- **El Niño context.** Season totals of the years whose July–October ONI is at or above +0.5, listed one by one, next to
  the rest. Descriptive: no p-value and no cause; SA5.5 found no detectable association with n = 25.
- **Output.** `reports/08/SA8.4.md`: Córdoba, Argentina and the 24 provinces, with source, period and which months are
  estimated or provisional. Nothing goes to the site until it is reviewed.

## SA8.8 design

- **Hot-spot CSV in static mode.** For the chosen area and map period, from the published 5° tiles, only points inside
  the area outline, with the same columns as the API export where the tiles carry them. At most 6 requests at a time,
  progress and cancel, and a stated limit on months if needed. The file carries source, period, processing level and
  "provisional" where it applies.
- **Shareable card.** A PNG drawn in the browser from data already on screen: area, month, the figure with its
  "estimated" or "provisional" flag, comparison with the median, a small year × month heatmap, source and period,
  project and author. Tokens and fonts of `docs/design.md`; ES and EN. Download always; `navigator.share` only where it
  exists. It must not read as an alert.

## SA8.5 design (fixed 2026-12-25)

**Source.** CHIRPS v3.0 monthly, `latam` GeoTIFF, 0.05°, final product (Climate Hazards Center, UC Santa Barbara; CC BY
4.0, <https://www.chc.ucsb.edu/data/chirps3>, read 2026-12-25; citation DOI 10.15780/G2JQ0P). 1991-01 to 2026-11
downloaded (431 files, 1.7 GB). It covers down to 60° S. The final product appears around the third week of the
next month, so the newest fire month may have no rainfall yet: shown as "no data", never filled with the
preliminary product.

- **Index.** SPI at 3 and 6 months: rainfall only. Not SPEI, because there is no evapotranspiration, and the text says
  "rainfall deficit", not "drought" in general.
- **Method.** Area rainfall = cos(latitude)-weighted mean over the area's 0.1° cells (each the mean of its valid 0.05°
  pixels), then accumulated over 3 or 6 months, then a gamma distribution per calendar month by maximum likelihood on
  the 1991–2020 reference, with the zero-rain probability mixed in, mapped to a standard normal and clipped to ±3.
  A window with any missing month has no value. A calendar month with fewer than 20 non-zero reference values has no
  SPI, and the reason is given. The reference excludes nothing: 2021 onwards is outside it.
- **Arid areas.** SPI is unstable where a 3-month total is often near zero (Patagonia, Cuyo in winter): the value
  carries a flag when more than 10 % of the reference totals are zero or their median is under 10 mm.
- **Output.** Per province and department: monthly rainfall, SPI-3, SPI-6, flags. Added to the static export as
  `rain/{id}.json` and to the manifest; the API gets the same payload.
- **UI (second step).** One row in the inspector with SPI-3 and its class, source and period, and a rainfall row in
  the Dashboard. Association only: no sentence links a deficit to fire as a cause.
- **SA5.3 (lags ONI → SPI → hot spots)** stays deferred until this is reviewed.

## SA8.3b design (fixed 2026-12-25, after the SA8.3 result)

The published department band covers 34–48 % instead of 80 %, so "unverified" is no longer an honest label for it.

- **Provinces** keep band A, now labelled validated on 2012–2025, except where the area itself is under 70 % in the
  report for that direction and period (CABA, Neuquén and others): those keep "unverified".
- **Departments** use B, fitted once on 2012–2025 out-of-fold residuals (the function of SA8.3, no new parameter), frozen
  and versioned next to the calibration. Same rule for departments under 70 %, but only monthly: with at most 14 years,
  the yearly figure of a single department is too noisy to decide.
- **Department, MODIS-eq, monthly** has no method that passes: the band is not drawn and the note says why.
- **Routes.** SA8.3 validated Terra+Aqua → S-NPP and S-NPP → Terra+Aqua. Other routes (Terra only in 2000–2002, NOAA-20
  as source) use the same method but are labelled unverified.
- **Yearly band B** only for years whose published months are all estimated; a mixed year has none, with the reason.
- **Drawn areas and the search box** keep A as unverified; under the size of a typical department the note adds that the
  band is probably too narrow.
- The site says that coverage on 2012–2025 does not prove coverage on 2000–2011.
- `band_method` and `verified` are already in the payload: no manifest version change.

## SA8.6 design (fixed 2026-12-25, before any trend was computed)

**Compare areas.** Up to 3 areas (provinces or departments) in the Dashboard: monthly series and annual totals on the
same scale, as hot spots or as hot spots per 1,000 km². Each area keeps its estimated and provisional marks. The
selection goes in the URL. No area is said to be "worse": counts depend on size, land cover and farming use.

**Province ranking.** Table of the 24 provinces for the month or year in view: hot spots, per 1,000 km², ratio to its
own median. Sortable; default order per 1,000 km².

**Trends.** Provinces and Argentina only; a department has too few hot spots for a yearly test.

- Data: annual totals. Primary series: observed MODIS Terra+Aqua, 2003–2022 (both satellites, one instrument, before
  the orbital drift). Check: VIIRS-eq, 2003–2025. The current year is never included.
- Size: Theil–Sen slope, as % of the median per decade, with a 95 % interval from a moving-block bootstrap (blocks of 3
  years, 2,000 draws, fixed seed).
- Test: two-sided Mann–Kendall, its variance inflated by the lag-1 autocorrelation of the detrended ranks when that is
  positive. Benjamini–Hochberg at 5 % over the 25 areas.
- Verdict: "increase" or "decrease" only if the primary series passes the adjusted test and the check has the same
  sign; if the sign differs, "inconclusive"; otherwise "no trend detected", which is not "no change".
- Power: simulated with the same length and spread, so the report says which change per decade 20 years could detect.
- Report `reports/08/SA8.6.md`. The site shows trends only after its review.

## SA8.7 design (fixed 2026-12-25)

- Source: MCD64A1 v6.1 monthly burned area, 500 m, 2000-11 to 2026-10, already aggregated to 0.1°. The default
  `--end` of the command, stale at 2025-12, becomes the newest complete month.
- Output: `burned/{id}.json` per province and department, monthly km² and the share of unmapped pixels; additive in
  the manifest. A month above 10 % unmapped is flagged; above 50 % it has no value. A month not published yet is "no
  data", never 0.
- UI: one inspector row (km² of the month and its median) and one Dashboard chart under the hot spots, on its own
  axis, never overlaid or summed.
- Text: burned area and hot spots measure different things; MCD64A1 misses small fires; it uses active fires as an
  input, so the two are not independent evidence.

## SA8.5 second step (fixed 2026-12-25, after the data review)

Reviewed: the November 2026 extremes are what the source files hold (San Juan, September–November: 98.6 mm against a
1991–2020 maximum of 65.7; Santa Cruz: 41.3 mm against a minimum of 50.1). Not checked against weather stations.

- **Classes shown** for SPI-3: at or below −1.5 "much less rain than usual", −1.5 to −1 "less", −1 to 1 "near usual", 1 to
  1.5 "more", 1.5 or above "much more". From ±2.5 the text adds that 30 reference years cannot size a value that rare.
- **Refresh.** A CHIRPS outage never blocks the site: the refresh warns and continues with the cached table. The publish
  check fails if rainfall that was live disappears or its history changes, like the other data.

## SA8.6 trend result and what the site says (2026-12-25, after review)

`reports/08/SA8.6.md`: no trend detected in any of the 25 areas. Argentina (−34 % per decade, p 0.020), Buenos Aires,
Córdoba (−63 %, p 0.018), Santiago del Estero and Chaco fall below 5 % one by one, and none does after the adjustment for 25 tests (lowest
adjusted p 0.10). The rule was fixed before the run and is not changed now. The test also finds too many trends on
autocorrelated noise (8–14 % instead of 5 %), one more reason not to relax it.

The site shows no slopes and no arrows: one sentence in the comparison view says that 20 years of MODIS do not
allow a trend to be told apart from year-to-year variation, that this is not proof of no change, and links the method.
Revisit with more years.

## SA8.7 additions (fixed 2026-12-25, before the code)

- **Where the site gets it.** The raw files are 5.3 GB behind an Earthdata login, which the deploy workflow does not have.
  The aggregated 0.1° table (1.6 MB) is committed under `backend/reference/` with its provenance, like the frozen
  calibration; `data/` stays out of git. One command appends new months where a login exists; the monthly refresh never
  needs it. Months after the table are "no data".
- **Unmapped share.** Denominator: land pixels of the area, counted once from the `Burn Date` layer (everything but
  water) with the same clip as the numerator, and stored per cell.
- **Median** of the month: 2001–2025, the app's definition for hot spots; months above 50 % unmapped are left out of it.
- The constant `LAST_YM` feeds an already published report: that report keeps its end; only the download default changes.
