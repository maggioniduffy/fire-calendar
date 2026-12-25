# Phase 8 — Open audit findings, then additions

Status: active (started 2026-12-25) · Depends on: 7 · Refs: `docs/architecture.md`, `docs/validation.md`

Order: findings first (SA8.1, SA8.2), then the additions in the order of the backlog in `plan.md`. Opus plans,
reviews and verifies; Sonnet builds and tests; Haiku does long runs, research and large reads.

## Tasks

| ID | Task | Agent | Done when |
|---|---|---|---|
| SA8.1 | Dependency advisories: web lockfile and LightGBM | Sonnet | `pnpm audit` and `pip-audit` clean, or each remaining one listed with the reason; all suites green |
| SA8.2 | Monthly refresh with a quality check before publishing (design below) | Sonnet | Unit tests per rule, a real run against the published site, workflow reviewed |
| SA8.3 | Validate the uncertainty bands per province and department | Haiku reads, Opus designs, Sonnet codes | Design fixed here before the run; `reports/08/SA8.3.md` |
| SA8.4 | Report on the 2026 fire season under El Niño (association, never cause) | Haiku reads, Sonnet codes | Design fixed here before the run; `reports/08/SA8.4.md` |
| SA8.5 | Drought and rainfall per area | Haiku researches the source | Source, license and access verified before any code |
| SA8.6 | Compare areas, trends and province ranking | Sonnet | e2e; trend method fixed here first |
| SA8.7 | Burned area (MCD64A1) next to the hot spots | Haiku runs, Sonnet codes | e2e; source and period shown |
| SA8.8 | Hot-spot CSV and shareable card in the published version | Sonnet | e2e in static mode |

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
| History | for a month at least 12 months before the published end, the national total (sum of provinces) of either scale differs by more than 1 %, or a province by more than 5 % and more than 20 hot spots |
| New months | a month after the published end has a national total of zero or no data, or above 3 times the maximum of that calendar month in the whole earlier series |
| Detections | the newest month of the series has no raw detections |
| Size | more than 20,000 files, or a file above 25 MB |

The thresholds are a priori choices, not fitted; they are constants in one place. A legitimate change (new calibration,
reprocessed history) is published by a manual run with an explicit `accept_changes` input, which reports the
failures but does not block; Size is never waived.

**Nothing new.** A scheduled run whose series ends where the published one does still publishes: standard processing
replaces provisional months.
