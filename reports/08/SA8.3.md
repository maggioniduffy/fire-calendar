# SA8.3: coverage of the 80 % bands of provinces and departments

Run 2026-12-25 with `firecal harmonize area-bands`. Source: FIRMS MODIS (Terra + Aqua) and VIIRS S-NPP hot spots on the 0.1 degree grid (default filter, no near-real-time rows); test period 2012-02 to 2025-12. Boundaries: geoBoundaries (province assignment as published).

## Design (fixed in `plan/08-backlog.md` before the run)

- Leave-one-year-out 2012-2025 with a 6-month gap. Factors, `k` and bounds come only from the training months of each fold. Area predictions apply the fold's block factors to the area's source counts by day/night; observed = target detections in the area's cells.
- A: the published band (block bounds scaled by the area's share of the block estimate, summed over blocks). B: conformal bounds fitted on areas of the same kind (inner leave-one-year-out, the bins and additive rule of `intervals.py`; no new parameters).
- Scored rows: area-months or area-years with a source count above zero.
- Pooled coverage interval: 95 % percentile interval from resampling whole test years 2,000 times (seed 20261225).
- Width: sum of widths / sum of predictions (as in `reports/02`); the mean of width / prediction over rows with a prediction above zero is also given.
- Terciles of the predicted count are cut within each direction, kind and period.
- Pass rule per kind x period x direction: pooled coverage in 75-90 %, at least 70 % in 11 of the 14 years, and at least 70 % in every tercile. The simplest method that passes is adopted.

## Control

Block-level (2.5 degree) conformal coverage recomputed in this run against `reports/02/baselines.md`; tolerance 1 point.

| Direction | Level | Rows | Published | This run | Within tolerance |
|---|---|---|---|---|---|
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | block-month | 7527 | 80.1 % | 80.1 % | yes |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | block-year | 859 | 80.7 % | 80.7 % | yes |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | block-month | 9129 | 80.2 % | 80.2 % | yes |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | block-year | 924 | 80.6 % | 80.6 % | yes |

## Areas

| Kind | Evaluated | Left out |
|---|---|---|
| province | 24 | 0 |
| department | 489 | 36 |

| Kind | Reason left out | Areas |
|---|---|---|
| department | rejected by the area model (area must be in [100, 3e+06] km2), with 0.1 degree cell centre inside | 11 |
| department | rejected by the area model (area must be in [100, 3e+06] km2), without any 0.1 degree cell centre inside | 25 |

Cells with at least one detection used: 20976.

## Verdict

| Direction | Kind | Period | A coverage | B coverage | A rule | B rule | Adopted |
|---|---|---|---|---|---|---|---|
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | 83.6 % (n=3629) | 80.7 % (n=3629) | pass | pass | A |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | 84.7 % (n=327) | 80.4 % (n=327) | pass | pass | A |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | 47.4 % (n=39256) | 81.6 % (n=39256) | fail | pass | B |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | 47.9 % (n=6349) | 80.1 % (n=6349) | fail | pass | B |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | 83.1 % (n=3836) | 80.4 % (n=3836) | pass | pass | A |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | 85.4 % (n=335) | 81.2 % (n=335) | pass | pass | A |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | 34.3 % (n=54705) | 80.0 % (n=54705) | fail | fail | none: stays unverified |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | 44.5 % (n=6741) | 79.4 % (n=6741) | fail | pass | B |

7 of 8 groups have a method that passes. Where none passes, the band stays "unverified" for that kind, period and direction.
A pass is on the pooled rows of a kind: single areas can be far below (see the worst areas). Nothing on the site changes with this report.

## Pooled scores

| Direction | Kind | Period | Method | Rows | Areas | Coverage | 95 % interval | Width (sum) | Width (mean) | Years >= 70 % | Lowest tercile |
|---|---|---|---|---|---|---|---|---|---|---|---|
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | A | 39256 | 489 | 47.4 % | 46.2 % to 48.6 % | 0.62 | 1.07 | 0 of 14 | 37.9 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | B | 39256 | 489 | 81.6 % | 81.0 % to 82.2 % | 0.95 | 2.06 | 14 of 14 | 80.4 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | A | 6349 | 489 | 47.9 % | 45.8 % to 49.7 % | 0.37 | 0.63 | 0 of 14 | 34.1 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | B | 6349 | 489 | 80.1 % | 78.0 % to 82.2 % | 0.58 | 1.63 | 14 of 14 | 79.5 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | A | 3629 | 24 | 83.6 % | 82.2 % to 84.8 % | 0.62 | 1.28 | 14 of 14 | 76.1 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | B | 3629 | 24 | 80.7 % | 79.3 % to 82.2 % | 0.51 | 1.49 | 14 of 14 | 79.0 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | A | 327 | 24 | 84.7 % | 80.9 % to 88.6 % | 0.37 | 0.66 | 13 of 14 | 77.1 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | B | 327 | 24 | 80.4 % | 76.0 % to 84.8 % | 0.30 | 0.66 | 11 of 14 | 78.9 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | A | 54705 | 489 | 34.3 % | 33.5 % to 35.1 % | 0.58 | 1.17 | 0 of 14 | 15.8 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | B | 54705 | 489 | 80.0 % | 79.3 % to 80.7 % | 0.92 | 3.74 | 14 of 14 | 67.8 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | A | 6741 | 489 | 44.5 % | 42.4 % to 46.4 % | 0.35 | 0.57 | 0 of 14 | 27.5 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | B | 6741 | 489 | 79.4 % | 77.5 % to 81.1 % | 0.56 | 1.99 | 14 of 14 | 77.8 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | A | 3836 | 24 | 83.1 % | 81.9 % to 84.3 % | 0.58 | 1.47 | 14 of 14 | 77.2 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | B | 3836 | 24 | 80.4 % | 78.5 % to 82.1 % | 0.49 | 1.42 | 14 of 14 | 80.0 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | A | 335 | 24 | 85.4 % | 80.9 % to 89.3 % | 0.35 | 0.54 | 14 of 14 | 79.5 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | B | 335 | 24 | 81.2 % | 76.3 % to 86.3 % | 0.30 | 0.85 | 12 of 14 | 79.5 % |

## Coverage per test year

Each cell: coverage (scored rows). 2012 starts in February.

### MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary)

| Year | province month A | province month B | province year A | province year B | department month A | department month B | department year A | department year B |
|---|---|---|---|---|---|---|---|---|
| 2012 | 87.6 % (241) | 85.9 % (241) | 95.8 % (24) | 83.3 % (24) | 47.7 % (2754) | 81.8 % (2754) | 47.7 % (451) | 79.4 % (451) |
| 2013 | 84.0 % (268) | 82.1 % (268) | 91.7 % (24) | 95.8 % (24) | 48.4 % (3148) | 82.5 % (3148) | 54.6 % (452) | 85.4 % (452) |
| 2014 | 83.8 % (265) | 78.9 % (265) | 83.3 % (24) | 83.3 % (24) | 44.4 % (2618) | 81.1 % (2618) | 46.6 % (442) | 73.5 % (442) |
| 2015 | 83.0 % (265) | 78.5 % (265) | 79.2 % (24) | 75.0 % (24) | 44.4 % (2973) | 80.4 % (2973) | 45.1 % (461) | 76.1 % (461) |
| 2016 | 79.3 % (261) | 77.4 % (261) | 91.7 % (24) | 87.5 % (24) | 44.5 % (2886) | 80.5 % (2886) | 49.5 % (465) | 73.5 % (465) |
| 2017 | 83.8 % (259) | 82.6 % (259) | 79.2 % (24) | 70.8 % (24) | 46.9 % (2935) | 81.1 % (2935) | 46.0 % (457) | 78.1 % (457) |
| 2018 | 86.5 % (260) | 82.3 % (260) | 87.0 % (23) | 87.0 % (23) | 51.7 % (2721) | 83.6 % (2721) | 46.4 % (461) | 81.8 % (461) |
| 2019 | 86.4 % (264) | 86.4 % (264) | 82.6 % (23) | 87.0 % (23) | 50.7 % (2683) | 82.9 % (2683) | 50.3 % (463) | 83.6 % (463) |
| 2020 | 85.4 % (261) | 81.6 % (261) | 91.3 % (23) | 87.0 % (23) | 50.3 % (3164) | 81.7 % (3164) | 50.8 % (465) | 83.4 % (465) |
| 2021 | 83.7 % (258) | 80.6 % (258) | 91.3 % (23) | 82.6 % (23) | 48.8 % (2711) | 82.1 % (2711) | 46.1 % (449) | 79.7 % (449) |
| 2022 | 79.2 % (260) | 77.3 % (260) | 69.6 % (23) | 69.6 % (23) | 45.6 % (3013) | 79.7 % (3013) | 50.4 % (458) | 81.4 % (458) |
| 2023 | 85.9 % (256) | 81.6 % (256) | 90.9 % (22) | 81.8 % (22) | 47.9 % (2685) | 83.0 % (2685) | 52.0 % (435) | 86.2 % (435) |
| 2024 | 82.2 % (253) | 76.3 % (253) | 73.9 % (23) | 65.2 % (23) | 46.9 % (2512) | 82.6 % (2512) | 46.3 % (445) | 83.4 % (445) |
| 2025 | 79.8 % (258) | 78.3 % (258) | 78.3 % (23) | 69.6 % (23) | 44.9 % (2453) | 79.4 % (2453) | 38.0 % (445) | 76.2 % (445) |

### S-NPP -> MODIS (Terra+Aqua), MODIS-eq

| Year | province month A | province month B | province year A | province year B | department month A | department month B | department year A | department year B |
|---|---|---|---|---|---|---|---|---|
| 2012 | 82.4 % (256) | 84.8 % (256) | 95.8 % (24) | 79.2 % (24) | 35.8 % (3697) | 81.8 % (3697) | 46.8 % (477) | 80.7 % (477) |
| 2013 | 82.4 % (278) | 82.4 % (278) | 91.7 % (24) | 91.7 % (24) | 35.8 % (4181) | 80.8 % (4181) | 47.7 % (484) | 81.2 % (484) |
| 2014 | 82.7 % (277) | 81.2 % (277) | 87.5 % (24) | 87.5 % (24) | 33.6 % (3590) | 81.1 % (3590) | 42.2 % (483) | 77.4 % (483) |
| 2015 | 79.9 % (279) | 77.8 % (279) | 70.8 % (24) | 62.5 % (24) | 34.6 % (3911) | 80.4 % (3911) | 41.1 % (482) | 77.4 % (482) |
| 2016 | 79.5 % (273) | 78.8 % (273) | 87.5 % (24) | 79.2 % (24) | 35.1 % (3767) | 80.7 % (3767) | 42.7 % (482) | 76.8 % (482) |
| 2017 | 83.9 % (274) | 80.7 % (274) | 83.3 % (24) | 79.2 % (24) | 35.6 % (3830) | 80.9 % (3830) | 44.5 % (481) | 76.7 % (481) |
| 2018 | 86.6 % (277) | 86.6 % (277) | 91.7 % (24) | 91.7 % (24) | 34.6 % (4026) | 81.2 % (4026) | 46.8 % (483) | 84.7 % (483) |
| 2019 | 86.2 % (275) | 78.5 % (275) | 91.7 % (24) | 91.7 % (24) | 35.9 % (3898) | 80.5 % (3898) | 50.8 % (484) | 83.7 % (484) |
| 2020 | 86.1 % (274) | 83.9 % (274) | 87.5 % (24) | 91.7 % (24) | 36.5 % (4301) | 79.5 % (4301) | 47.8 % (485) | 83.7 % (485) |
| 2021 | 84.8 % (276) | 79.7 % (276) | 87.5 % (24) | 79.2 % (24) | 33.9 % (3997) | 80.9 % (3997) | 44.4 % (482) | 77.2 % (482) |
| 2022 | 82.6 % (276) | 77.9 % (276) | 70.8 % (24) | 70.8 % (24) | 33.2 % (4197) | 77.8 % (4197) | 46.5 % (482) | 78.8 % (482) |
| 2023 | 84.8 % (277) | 83.4 % (277) | 91.7 % (24) | 91.7 % (24) | 32.7 % (3951) | 79.7 % (3951) | 45.8 % (480) | 82.1 % (480) |
| 2024 | 82.4 % (272) | 76.8 % (272) | 87.0 % (23) | 73.9 % (23) | 33.0 % (3675) | 78.4 % (3675) | 41.5 % (479) | 78.7 % (479) |
| 2025 | 79.0 % (272) | 72.8 % (272) | 70.8 % (24) | 66.7 % (24) | 30.1 % (3684) | 77.0 % (3684) | 34.4 % (477) | 71.9 % (477) |

## Coverage per tercile of the predicted count

| Direction | Kind | Period | Tercile | Predicted range | Rows | A coverage | B coverage |
|---|---|---|---|---|---|---|---|
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | 1 | 1.8 to 82.3 | 1210 | 76.1 % | 79.0 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | 2 | 82.3 to 385.9 | 1209 | 87.4 % | 82.4 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | 3 | 386.3 to 24887.6 | 1210 | 87.3 % | 80.7 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | 1 | 3.7 to 1808.7 | 109 | 77.1 % | 78.9 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | 2 | 1827.7 to 6751.2 | 109 | 85.3 % | 80.7 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | 3 | 6769.5 to 78399.3 | 109 | 91.7 % | 81.7 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | 1 | 0.7 to 6.8 | 13087 | 37.9 % | 82.5 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | 2 | 6.8 to 25.6 | 13084 | 45.3 % | 81.8 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | 3 | 25.6 to 8400.2 | 13085 | 58.9 % | 80.4 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | 1 | 0.9 to 34.2 | 2117 | 34.1 % | 79.5 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | 2 | 34.2 to 180.8 | 2116 | 46.7 % | 79.9 % |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | 3 | 181.0 to 29140.3 | 2116 | 62.8 % | 81.0 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | 1 | 0.1 to 19.8 | 1279 | 77.2 % | 80.0 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | 2 | 19.9 to 100.7 | 1278 | 83.5 % | 80.3 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | 3 | 101.0 to 6343.3 | 1279 | 88.6 % | 80.8 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | 1 | 0.1 to 487.9 | 112 | 79.5 % | 79.5 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | 2 | 500.1 to 1814.5 | 111 | 86.5 % | 82.9 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | 3 | 1815.7 to 23707.8 | 112 | 90.2 % | 81.2 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | 1 | 0.0 to 0.9 | 18235 | 15.8 % | 94.4 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | 2 | 0.9 to 4.5 | 18235 | 34.9 % | 67.8 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | 3 | 4.5 to 3833.1 | 18235 | 52.4 % | 78.0 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | 1 | 0.1 to 9.6 | 2247 | 27.5 % | 79.5 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | 2 | 9.6 to 49.9 | 2247 | 45.6 % | 77.8 % |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | 3 | 50.0 to 9641.0 | 2247 | 60.5 % | 80.8 % |

## Areas with the worst coverage

The 5 lowest of each group (n = scored rows of the area; a small n makes the figure noisy, at most 14 for years). The last column counts the areas below 70 %.

| Direction | Kind | Period | Method | Lowest areas | Below 70 % |
|---|---|---|---|---|---|
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | A | p-ciudad-autonoma-de-buenos-aires 0.0 % (n=11); p-neuquen 42.5 % (n=167); p-jujuy 65.0 % (n=160); p-tierra-del-fuego 65.8 % (n=38); p-catamarca 66.5 % (n=158) | 5 of 24 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | month | B | p-ciudad-autonoma-de-buenos-aires 0.0 % (n=11); p-neuquen 43.7 % (n=167); p-tierra-del-fuego 44.7 % (n=38); p-salta 69.9 % (n=166); p-buenos-aires 70.7 % (n=167) | 4 of 24 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | A | p-ciudad-autonoma-de-buenos-aires 16.7 % (n=6); p-neuquen 21.4 % (n=14); p-jujuy 50.0 % (n=14); p-tierra-del-fuego 69.2 % (n=13); p-salta 71.4 % (n=14) | 4 of 24 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | province | year | B | p-ciudad-autonoma-de-buenos-aires 16.7 % (n=6); p-neuquen 28.6 % (n=14); p-buenos-aires 50.0 % (n=14); p-tierra-del-fuego 61.5 % (n=13); p-entre-rios 64.3 % (n=14) | 6 of 24 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | A | d-jujuy-tilcara 0.0 % (n=5); d-la-rioja-castro-barros 0.0 % (n=5); d-buenos-aires-berisso 0.0 % (n=2); d-tierra-del-fuego-ushuaia 0.0 % (n=1); d-buenos-aires-mercedes 4.4 % (n=45) | 461 of 489 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | month | B | d-neuquen-anelo 22.8 % (n=136); d-buenos-aires-carmen-de-areco 45.5 % (n=11); d-neuquen-los-lagos 45.5 % (n=11); d-mendoza-malargue 50.8 % (n=126); d-corrientes-capital 51.1 % (n=47) | 40 of 489 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | A | d-corrientes-capital 0.0 % (n=14); d-mendoza-junin 0.0 % (n=14); d-misiones-san-javier 0.0 % (n=14); d-santiago-del-estero-rivadavia 0.0 % (n=14); d-catamarca-capital 0.0 % (n=13) | 384 of 489 |
| MODIS (Terra+Aqua) -> S-NPP, VIIRS-eq (primary) | department | year | B | d-santiago-del-estero-rivadavia 7.1 % (n=14); d-misiones-san-javier 14.3 % (n=14); d-neuquen-anelo 14.3 % (n=14); d-neuquen-confluencia 21.4 % (n=14); d-santa-cruz-deseado 21.4 % (n=14) | 104 of 489 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | A | p-ciudad-autonoma-de-buenos-aires 0.0 % (n=26); p-jujuy 61.7 % (n=167); p-catamarca 66.5 % (n=167); p-entre-rios 73.1 % (n=167); p-salta 74.3 % (n=167) | 3 of 24 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | month | B | p-salta 64.7 % (n=167); p-buenos-aires 67.1 % (n=167); p-neuquen 70.7 % (n=167); p-santa-cruz 73.1 % (n=167); p-entre-rios 73.7 % (n=167) | 2 of 24 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | A | p-ciudad-autonoma-de-buenos-aires 7.7 % (n=13); p-entre-rios 64.3 % (n=14); p-salta 64.3 % (n=14); p-buenos-aires 71.4 % (n=14); p-catamarca 71.4 % (n=14) | 3 of 24 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | province | year | B | p-buenos-aires 50.0 % (n=14); p-tierra-del-fuego 50.0 % (n=14); p-entre-rios 64.3 % (n=14); p-neuquen 64.3 % (n=14); p-ciudad-autonoma-de-buenos-aires 69.2 % (n=13) | 5 of 24 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | A | d-buenos-aires-capitan-sarmiento 0.0 % (n=56); d-la-rioja-sanagasta 0.0 % (n=25); d-buenos-aires-carmen-de-areco 0.0 % (n=21); d-la-rioja-castro-barros 0.0 % (n=18); d-jujuy-valle-grande 2.4 % (n=41) | 465 of 489 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | month | B | d-neuquen-pehuenches 55.6 % (n=162); d-neuquen-anelo 55.7 % (n=167); d-jujuy-santa-barbara 56.7 % (n=150); d-entre-rios-victoria 57.2 % (n=138); d-santa-fe-las-colonias 60.1 % (n=163) | 36 of 489 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | A | d-buenos-aires-arrecifes 0.0 % (n=14); d-buenos-aires-berisso 0.0 % (n=14); d-corrientes-capital 0.0 % (n=14); d-mendoza-junin 0.0 % (n=14); d-misiones-san-javier 0.0 % (n=14) | 398 of 489 |
| S-NPP -> MODIS (Terra+Aqua), MODIS-eq | department | year | B | d-jujuy-santa-barbara 21.4 % (n=14); d-santiago-del-estero-rivadavia 21.4 % (n=14); d-buenos-aires-canuelas 28.6 % (n=14); d-cordoba-capital 28.6 % (n=14); d-neuquen-anelo 28.6 % (n=14) | 105 of 489 |

## Limits

- Coverage measured on 2012-2025 does not prove coverage on 2000-2011, where no S-NPP exists and the bands of VIIRS-eq are actually shown. The site must say so.
- 2000-2002 VIIRS-eq uses the Terra-only factor (no Aqua); that route is not evaluated here.
- Rows without a source count are not scored: there the band is [0, 0] even if the target sensor detects something.
- Block-year calibration (A and B) reuses `intervals.py`: inner training years cut by the gap enter as partial-year totals.
- Areas of one year are not independent; the interval resamples only 14 years.
