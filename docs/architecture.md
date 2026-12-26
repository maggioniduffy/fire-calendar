# Architecture

Same as clima-ideas, with the `firecal` package.

## Structure

```
backend/            uv, Python 3.12
  src/firecal/
    io/             downloads and ingestion (FIRMS per country, FIRMS API, ONI)
    stages/         grid/, harmonize/, calendar/, enso/  (one folder per phase)
    layers/         layer writing + manifest
    api/            FastAPI, read-only over data/processed
    cli.py          `firecal <stage> <step>`
  tests/            unit (fast) and slow (marked)
web/                pnpm, Vite, React, TypeScript, deck.gl
  src/i18n/         es.ts and en.ts: all UI texts
  src/theme/        tokens (see docs/design.md)
  e2e/              Playwright, with fake fixtures
data/               raw/ interim/ processed/  (out of git)
reports/            per-phase reports (reports/NN/<ID>.md)
Makefile            install, dev, test, lint
```

## Flow

`io` downloads → `stages/*` computes → `layers` publishes to `data/processed/<layer_id>/` → API serves → web draws.
Each step is an idempotent CLI command (`firecal <stage> <step>`).

## Layer contract

`data/processed/<layer_id>/manifest.json`:

```json
{
  "id": "fire-grid",
  "title": "Hot spots per cell",
  "kind": "events | points | grid | series | polygons",
  "source": "NASA FIRMS (MODIS C6.1, VIIRS 375 m)",
  "period": "2000-11-01/2026-08-31",
  "license": "NASA open data",
  "updated_at": "ISO-8601",
  "experimental": false,
  "files": ["grid.parquet"]
}
```

`experimental` is optional. Modeled layers (harmonized series) add `method`, `calibration_version` and `notes`
(lists per language `es`/`en`), also optional. Tables in Parquet/GeoParquet. The UI takes source and period from the
manifest. The API validates the manifest with pydantic and serves only files listed in `files`.

## API

`GET /health` · `GET /layers` · `GET /layers/{id}` · `GET /layers/{id}/data` · `POST /calendar` ·
`POST /stats` · `POST /cells` · `POST /detections` · `POST /export.csv` (phase 3) · `POST /rain` (SA8.5) · `POST /burned` (SA8.7).

`/cells` returns positive 0.1° cell counts; `/detections` returns raw FIRMS points and requires a `bbox`. Both
accept one `month` (`YYYY-MM`), a contiguous `start`/`end` range (`YYYY-MM`), or a season defined by distinct
`months` (1–12) and a `years` span (`[first, last]`). A season selects those calendar months independently in
each year, without wrapping across year boundaries. Single-month responses keep their existing shape; range and
season cell responses sum monthly values, while detections include only dates in the selected months. When a
range or season has more detections than the response cap, the API samples evenly across the sorted points so
the full period is represented; month requests retain the existing earliest-points cap.

## Rainfall (SA8.5)

`firecal rain download` fetches CHIRPS months into `data/raw/chirps3` (at most 4 requests at a time, sha256
manifest); `firecal rain build` turns them into a national 0.1° table, `data/interim/rain` (`index.json` plus one
parquet per month, about 100 MB). Both run in `make data`. Once a month is in the table its raw file is not needed:
`download` asks the server (HEAD) for every month and fetches only those that are missing or changed.

`POST /rain` takes `area` or `preset` (nothing else) and returns the whole period: `meta`, `n_cells`, `period`,
monthly `mm`, and `spi3` / `spi6`, each with `values` (one per month), `arid` and `no_spi` (both one entry per
calendar month, January first; the arid flag is computed from the totals of that window and calendar month).
The static export writes the same payload as `rain/{id}.json` and adds a `rain` block to `manifest.json` (contract
version 1, additive). Without a table the export has neither.

Refresh: a failed `rain download` (or one longer than `RAIN_TIMEOUT`, 30 min) prints a warning and `make data`
goes on with the table that exists; `rain build` still fails on corrupt data; with no table at all the export has
no rain.

History: `backend/reference/rain` holds the monthly mm of every province and department (about 2 MB, written by
`firecal rain freeze` from a full table). `deploy-demo` runs `make data RAIN_ARGS=--after-history`, which downloads only
the later months, and `publish export` appends them. In the first run on GitHub the CHIRPS server stopped accepting
connections after 74 files, so the full download cannot be relied on there. A table that covers the whole history is
used as it is. Run `freeze` again after a boundary change, and about once a year to keep the download short.

`firecal publish check` reads the rain too. Rule `Rain`: rainfall must end at most 6 months
before the calendar (a truncated table is not published); once live it must still be there, must not end
earlier or start in another month, and at least 12 months before the published end a province may not differ by more
than 5 % and 5 mm, nor the total of the provinces by more than 1 %; no published value may vanish. Rule `Rain files`
(never waived): when the manifest announces rain, every area has a file with finite, non-negative values.
Burned area has the same two rules (`Burned area`, `Burned files`), stricter: its table is committed, so any published
month that changes fails unless the change is accepted.

## Area bands (SA8.3b)

`firecal harmonize area-bands-freeze` writes, once per calibration version,
`backend/calibrations/area-bands-{version}.json` (plus `.sha256`): department bounds, per-area coverage on
2012-2025 and a fingerprint of each area's 0.1° cells. It is never refitted at run time. `POST /calendar` and the
static export treat a request as a known province or department when its cells are exactly those of one (no id is
sent); anything else keeps the block-proportional band, unverified. Additive keys for known areas:
`band.area_validation` and `route` on each band row. `band.verified` is about the monthly band; each row has its own
`verified`. A department's own monthly coverage decides both its monthly and its yearly label. A calibration without
its file leaves every area unverified: run the command after a new calibration.

## Burned area (SA8.7)

MCD64A1 files are behind an Earthdata login, so the site does not build them: the national table is committed in
`backend/reference/burned` (`mcd64a1_0.1.parquet`, a byte copy of `data/interim/burned`, plus the months appended
later; `land_0.1.parquet`, land pixels per 0.1° cell; `provenance.json`). Rows are sparse: an absent cell of a month
is a true zero, a month absent from the table has no data.

- `firecal burned append` (where a login exists) downloads the months after the table, grids them and appends them,
  stopping at the first month without all its tiles; then commit the three files. No credential is read or stored.
  The deploy and the monthly refresh never need it.
- `firecal burned reference` rebuilds the directory from `data/interim/burned` and the raw files.
- `POST /burned` takes `area` or `preset` and returns `meta`, `n_cells`, `land_km2`, `period`, monthly `km2`,
  `unmapped` (share of the land pixels) and `flags` (`partial` above 10 %, `no_value` above 50 %, `no_data`), and
  `median` per calendar month (2001–2025). The static export writes the same as `burned/{id}.json` and adds a
  `burned` block to `manifest.json` (contract version 1, additive).
- The water mask of the source differs a little between years; land pixels are counted from one month
  (`provenance.json`), and a share is capped at 1.

## Static publishing

Online there is no API: results are precomputed per area (provinces and departments) by `firecal publish export`
(`make static-export`) as JSON and CSV files with paths that mimic the API's. The static web reads them when the build
has `VITE_DATA_URL` and, without that variable, uses `/api` as in local. `make static-site` puts the build and the
export in one directory, which the manual `deploy-demo` workflow uploads to Cloudflare Pages (project
`fire-calendar`). Its GitHub Actions secrets are `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and
`FIRMS_MAP_KEY`. Contract: [plan/07-submission.md](../plan/07-submission.md).

## Tests

- Unit with synthetic data of known result (pytest, vitest).
- e2e with fake layers in `web/e2e/fixtures/` (Playwright), without depending on real data.
- `@pytest.mark.slow`: real data or long runs; outside CI.
- CI (GitHub Actions): ruff, pytest, eslint, tsc, vitest, Playwright.
