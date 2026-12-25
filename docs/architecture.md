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
`POST /stats` · `POST /cells` · `POST /detections` · `POST /export.csv` (phase 3).

`/cells` returns positive 0.1° cell counts; `/detections` returns raw FIRMS points and requires a `bbox`. Both
accept one `month` (`YYYY-MM`), a contiguous `start`/`end` range (`YYYY-MM`), or a season defined by distinct
`months` (1–12) and a `years` span (`[first, last]`). A season selects those calendar months independently in
each year, without wrapping across year boundaries. Single-month responses keep their existing shape; range and
season cell responses sum monthly values, while detections include only dates in the selected months. When a
range or season has more detections than the response cap, the API samples evenly across the sorted points so
the full period is represented; month requests retain the existing earliest-points cap.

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
