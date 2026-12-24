# Phase 4 — Web app

Status: done 2026-11-15 (SA4.10–SA4.14 added the same day; SA4.15 on 2026-11-16); SA4.16–SA4.18 (UI audit) on 2026-12-24 · Depends on: 0, 3 · Refs: `docs/design.md`

## Goal

The challenge app with the layout of the design canvas: choose area and period, see the fire history and download
it.

## Tasks

| ID | Task | Agent | Done when |
|---|---|---|---|
| SA4.1 | Area: draw on the map, enter lat/lon + radius, "Use my location" (asks permission; default radius ~230 km); initial view: Córdoba province | Sonnet | e2e of each mode; without permission it stays on Córdoba — **done 2026-11-15** (keyboard-only drawing open for SA4.7) |
| SA4.2 | deck.gl map with hot spots (raw or cells depending on zoom) and the selected area | Sonnet | e2e: changes when the area moves — **done 2026-11-15** (zoom ≥ 8 detection mode covered by backend tests only) |
| SA4.3 | Calendar: year × month heatmap with a colorblind-safe sequential ramp; tooltip with count and source | Sonnet | e2e + vitest of the color scale — **done 2026-11-15** |
| SA4.4 | Anomalies: year × month vs. median with a blue/orange diverging ramp; current month highlighted with the accent | Sonnet | e2e — **done 2026-11-15** |
| SA4.5 | Inspector: SA3.4 figures, series selector: reported per sensor, MODIS-equivalent or VIIRS-equivalent (2000–2011 marked "estimated"), calibration version, source and period | Sonnet | e2e — **done 2026-11-15** (Reported = per-sensor columns of `/calendar`; ENSO row hidden until phase 5) |
| SA4.6 | CSV downloads (hot spots and calendar) | Sonnet | e2e: the file downloads with the SA3.6 columns — **done 2026-11-15** (hot-spot button is removed after the first 404) |
| SA4.8 | "Dashboard" view of the selected area (tab next to the map), charts linked to each other and to the calendar: harmonized monthly series with uncertainty band and per-sensor series; totals per year; seasonality (median and p10–p90 per month with the current year on top); monthly anomaly; day/night split and FRP distribution; ENSO phase and drought (if phase 5 exists). Each chart with source and period, exportable as PNG and CSV | Sonnet | e2e: choose area → charts with the same totals as SA3.4; vitest of scales — **done 2026-11-15** (day/night, FRP and ENSO charts deferred: no payload provides them) |
| SA4.7 | Accessibility: AA contrast, keyboard, visible focus, phone width | Sonnet | Playwright + axe with no errors — **done 2026-11-15** (`e2e/a11y.spec.ts`; keyboard-only polygon drawing out of scope, lat/lon + radius is the keyboard alternative) |
| SA4.9 | Calendar strip readable on desktop: grid turned sideways (years across, months down, summary/toggle/legend in a side column) and a drag handle to resize the strip (pointer + keyboard, height kept in `localStorage`, hidden at phone width) | Opus + Sonnet | vitest of the arrow keys + e2e of drag, keyboard, reload and layout — **done 2026-11-15** |
| SA4.10 | Shell: top bar removed; hover header at the top edge (icon + "Fire Calendar - NASA Space Apps Challenge"); settings gear bottom-left opening a modal (theme, language, challenge, author); flame emblem as favicon and app icon | Codex | vitest of the modal + e2e of hover header and settings — **done 2026-11-15** |
| SA4.11 | Calendar Nov–Dec rows hidden under the ENSO strip at 1440×720 (hover blocked) | Codex | e2e: hover on Nov and Dec shows the tooltip at 1440×720 — **done 2026-11-15** (rows shrink to fit with the ENSO row; scroll only at the minimum strip height; gear clears the legend) |
| SA4.12 | API `/cells` and `/detections` over a range (start→end) or a season (months × year span); single-month answers unchanged | Codex | pytest: range = sum of months, season filter, total = `/calendar` sum, month regression — **done 2026-11-15** (detections over the cap are an evenly spaced sample for ranges and seasons) |
| SA4.13 | Static export: raw detections as 1° tiles per month; static client sums cells and loads detections for ranges and seasons | Codex | pytest of the tile writer + vitest of the static client; export size reported — **done 2026-11-15** (5° tiles by default: ~22 files per month instead of ~233, to stay under the Pages file limit) |
| SA4.14 | Period selection UI: month, range (shift-click or pickers), season; map overlay shows period and summed total | Codex | vitest of reducer/request + e2e on API and static fixtures — **done 2026-11-15** (shift-click or Shift+Enter for a range; season = month chips + year span; `?range=` and `?season=` in the URL) |
| SA4.15 | Left panel: no horizontal crop (selects, notes) at narrow widths, plus a drag/keyboard resizer on its right edge (min 240 px, max 40% of the viewport or 560 px, width remembered) | Sonnet | vitest of the clamp/key helpers + e2e of drag, keyboard, persistence and no overflow (es/en, light/dark, API and static) — **done 2026-11-16** |
| SA4.16 | Shell and controls after the UI audit: one place for the gear, month stepper shared by both tabs, phone header in the flow, 44 px selects, series on one row, hover states (findings U1–U6) | Sonnet | e2e at 1440, 1024 and 390 px, axe clean, Opus reviews screenshots — **done 2026-12-24** |
| SA4.17 | Map and inspector: nothing covers the area or the attribution on narrow maps; the month's figure leads, provenance in a disclosure with a short source line always visible (U7–U10) | Sonnet | same — **done 2026-12-24** |
| SA4.18 | Calendar and Dashboard: labels never collide, tooltip never clipped, chosen month in view on phones, no nested scroll on phones, one short source line per chart (U11–U16) | Sonnet | same — **done 2026-12-24** |

## UI audit (2026-12-24)

Static build with the real export, Chromium, light and dark, at 1440×800, 1024×768 and 390 px wide. Checklists used: the
"ui-ux-pro-max" rules (accessibility, touch, layout, charts) and the "taste" workspace, operations and data-picture
guides. `docs/design.md` wins where they disagree (palette, IBM Plex, no decoration). The CARTO base map did not load
in this environment, so contrast against real tiles is unverified.

| ID | Finding | Correction |
|---|---|---|
| U1 | The settings gear floats: on desktop it costs the calendar a 64 px gutter; on phones it is `fixed`, scrolls over the content and also takes the gutter | Gear at the right end of the center card's head row at every width, in the flow; both gutters removed |
| U2 | On phones the hover header stays open after a touch and covers the area name | At ≤ 800 px it is a static bar at the top of the page; the hover behavior stays on wider screens |
| U3 | The Map tab has no way to step month by month except 10 px calendar cells | One stepper (previous, month, next) in the head row, shared by Map and Dashboard; the Dashboard's own is removed |
| U4 | Native selects are 19 px tall and unstyled next to 44 px controls | 44 px, `--raised`, 8 px radius, own chevron |
| U5 | "Series" sits below the fold at 800 px: long note, stacked buttons, a double gap under its heading | Three buttons on one row, shorter custom-area note, regular gaps |
| U6 | Buttons have no hover or pressed feedback | Hover and active states from tokens; none on disabled |
| U7 | On narrow maps the month card and the legend cover the area outline, and the legend covers the OpenStreetMap/CARTO attribution, which the license requires | Below 560 px of map width both leave the overlay: month above the map, legend below it |
| U8 | The month's figure has the same weight as the calibration version; an eight-line English source paragraph dominates the inspector | Figure at 28 px first, then its comparison with the median; full source, level, period and calibration in a "Source and method" disclosure; short localized source and period always visible. Estimated, provisional and unverified notes stay outside the disclosure |
| U9 | "5422" and "5.422" for the same figure; "165.864,2" total; values break in the middle ("percentil / 96") | Thousands always grouped; Dashboard total without decimals; anomaly and percentile never break inside a unit |
| U10 | The date range is glued to the first row; the "Provisional" flag is indented | Spacing from tokens |
| U11 | Month labels overlap when rows are shorter than the text; "2025" and "2026" overlap at 1024 px | Show every other (or third) month label when rows are short; year labels keep a minimum distance |
| U12 | The calendar tooltip is clipped by its scroll container in the lower rows | Tooltip placed so that it is always fully visible |
| U13 | On phones the calendar opens at 2000 while the chosen month is 2026, and nothing says that it scrolls | Scroll the chosen month into view inside the grid only; month labels stay pinned |
| U14 | On phones the Dashboard scrolls inside a 70 dvh box | Natural height on phones |
| U15 | Every chart repeats the full English source; the first chart starts below the fold | Short localized source and period per chart, full text once at the end; compact chart heads |
| U16 | CSV and PNG look like plain text | Buttons with a surface and an accessible name that includes the chart |

Not changed: calendar cells stay below 24 px on desktop (27 years × 12 months); the shared stepper and the grid's
keyboard navigation are the equivalent controls.

Found while reviewing and fixed too: the "estimated" texts said "from MODIS, 2000–2011" for months estimated another
way (2026-07 and 2026-11 from NOAA-20 moved to the S-NPP scale, MODIS-eq 2026-10 from VIIRS); the map had no visible
keyboard focus, because deck.gl removes it (the tab-order test only passed when the map loaded late).

Open: contrast on real CARTO tiles, a real phone, Safari and Firefox are unverified.
