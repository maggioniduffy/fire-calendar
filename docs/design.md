# Design

Source: canvas "Clima Ideas — Main page wireframe" (https://claude.ai/artifact/LPUfQ1KS8iZA9rkipwoi3Y),
artboard "Mockup con datos de ejemplo" (mockup with sample data; `project/Mockup.dc.html`); the wireframes are not
the goal. Shared rules with clima-ideas. UI copy quoted below is the Spanish text; English lives in
`web/src/i18n/en.ts`.

## UI rules

- No labels, badges or secondary descriptions: hierarchy, color and shape explain.
- Never pure white or pure black: light themes with a cream tone, dark ones with a blue tone.
- Same layout in both themes: same regions and same boxes; only the tokens change.
- Accent reserved for what matters (current month, anomaly, selection).
- Only what works: no navigation, filters or buttons without an action are shown; whatever is not wired up yet
  stays hidden.
- Minimum WCAG AA contrast.

## Layout

### Header

No top bar. The header (flame emblem and "Calendario de fuego - NASA Space Apps Challenge") hides above the top
edge and slides in when the pointer reaches it. Up to 800 px wide there is no hover: it is a static bar, first
thing on the page. Theme, language, challenge and author are in the settings dialog, opened by the gear in the head
row of the center card. No section navigation.

### Left panel

240 px `aside`, one card:

- **Layers:** 18 px checkboxes in 40 px rows: MODIS hot spots, VIIRS hot spots, selected area, localities.
- **Series:** segmented control (Reported / MODIS-eq / VIIRS-eq), three buttons on one row (also at the 240 px
  minimum), inside a `--raised` container with 10 px radius; active button `--ctrl`.
- **ENSO phase:** 2×2 segmented control (All / El Niño / La Niña / Neutral) that filters the active months.
- **Period:** two 44 px mono buttons (2000, 2026).
- At the bottom, "Sobre los datos" (notes): cells and period, and the short source line ("NASA FIRMS, MODIS y VIIRS · 2000-11 a
  2026-11", built from the data period).

### Main column

- **Head row** of the center card, one row that wraps: the Map / Dashboard / Compare tabs on the left; the month stepper
  (previous, month "2026-11" in mono, next; drawn chevrons; disabled at both ends; the full month name is in its
  accessible name); the settings gear at the far right. When the card is too narrow (phones) the stepper takes a
  second line; tabs and gear stay on the first. The stepper is shared by all tabs, and stepping returns the map to
  single-month mode. It always shows the chosen month; a range or season is named by the map card.
- **Map:** card with flex 1 and a 400 px minimum height; monochrome base map with the slate relief
  (`--relief-0..3`) and `--water`; hot spots as `--accent` marks with a `--casing` outline. Top right, an overlay
  card with the chosen month in 20 px mono (a range or season label in 16 px) and below it a 12 px `--text-muted`
  line ("N focos en el área", i.e. "N hot spots in the area"). Bottom left, the legend, without a border. Below
  560 px of map width (container query) neither lies over the map: the count is a row above it and the legend a
  block below it; in single-month mode that row does not repeat the stepper's month (kept for screen readers), in
  range and season mode it shows the label ("1 month" in the singular). The area is fitted clear of whatever lies on the canvas, the basemap attribution included, and
  is fitted again on resize until the user pans or zooms. The attribution is always fully visible.
- **Row of cards** below the map:
  - **Inspector** (`1 1 300px`), in this order: `h2` "Area · month" (no date range under it: the source line gives the period);
    the provisional flag and note when they apply; the figure of the month in 28 px mono with its "estimated" flag
    beside it (in the Reported view the two per-sensor counts share that place); anomaly ("+13 % · p80"), median of the
    month and most active month (short month name) in 28 px rows, label left and mono value right, never breaking
    inside a unit and never leaving the "·" at the end of a line; a
    short source and period line that is always visible; a "Fuente y método" ("Source and method") disclosure (44 px
    summary) with the provisional, estimated (see "Estimated values"), drift, early VIIRS-eq, reported and unverified-band
    notes, the full source text, source level, data period and calibration version; downloads. When rainfall
    is published, its rows follow the hot-spot figures (see "Rainfall").
  - **Calendar** (`1.6 1 420px`): one sentence with the main finding, among its notes; the year × month heatmap; and the
    chart of the series against the climatology: bars in `--text`, p25–p75 band in `--secondary` at 0.55 opacity
    and months above p90 in `--accent` with a `--casing` outline.
  - **Most active months** (`1 1 300px`): the count in mono `--text-muted` in the title; 48 px rows with dot, month
    and place, count and date in mono; the chosen row on `--raised` with the dot in `--accent`.
- **Timeline** at the bottom: previous / play / next 44 px buttons (play on `--ctrl`); 2000–2026 track with one
  ENSO phase band per year (El Niño `--ctrl`, La Niña `--border`, Neutral `--bg`), `--accent` marks on the most
  active months and a 5 px `--accent` playhead. Play advances month by month through the map and the inspector.
  El Niño / La Niña / Neutral legend.

### Explanations

The design speaks first: labels, legends and marks say what they can, and a sentence stays only when it adds something.

- Explanations are closed by default behind an "i" button (44 px target, 20 px icon, `aria-expanded`, filled with
  `--ctrl` when open) in the header of each card, the Dashboard total, the calendar, the burned-area row and the left
  panel. In the inspector they are inside "Fuente y método". There is no global setting for this.
- Always in view, never behind a button: the short source and period of the figures (once under the Dashboard total for
  the cards that share it), the marks "estimado", "provisorio", "sin verificar" and "deriva orbital", missing-data and
  error messages, and the ENSO line "Asociación, no causa. Retrospectivo; no es un sistema de alerta."
- Legends show the mark itself (dashed line, hollow point), so their labels do not describe it.

### Downloads and shareable card

- Downloads close the inspector. In the published version the hot-spot CSV is built in the browser from the 5° tiles
  (at most 36 months, 6 requests at a time, progress bar and a "Cancelar" button); after it, one line says why the
  number of rows is not the map total, and another names the months with no raw detections.
- "Tarjeta (PNG)" opens a dialog with the preview, "Descargar PNG" and, only where the browser can share files,
  "Compartir".
- The card is 1200 × 630 on `--surface`: project, area (with its province for a department) and month across the top;
  the figure with its "estimado" / "provisorio" chips on `--raised` and the median comparison on the left; the year ×
  month heatmap (calendar ramp, chosen month outlined in `--accent` with `--casing`) on the right; notes, source,
  period and author at the bottom. No warning colors or icons: it must not read as an alert. Custom areas are named
  "Área personalizada", so no coordinates or location are written.

### Dashboard tab

The center card has three tabs: **Map**, **Dashboard** (2026-11-15) and **Compare** (2026-12-26, below). The
Dashboard shows the selected area as a grid of chart cards on `--raised`, built only from the `/calendar` and
`/stats` payloads:

- A headline total for the period (`key_figures.total`, no decimals), the short source line and, when it applies, the number of
  estimated months. Its notes hold the cell count, what "estimated" means and the full source text.
- Harmonized monthly series with its uncertainty band (always labelled "unverified" for arbitrary areas) and the
  per-sensor reported series; estimated months are dashed. Total per year (partial years drawn lighter).
  Seasonality: the p10–p90 range (wide, light) and the "normal" band p25–p75 (narrower, on top; `--secondary` at 0.55
  opacity) per calendar month, the median line above them and the latest year on top in `--accent` with a `--casing`
  outline. Monthly anomaly: value minus the median of that calendar month, diverging
  blue (below) / orange (above) around a neutral zero line.
- Each card: title with compact `CSV` / `PNG` buttons on the same row (on `--surface`; their accessible names
  include the chart title; the CSV holds exactly the plotted rows), a legend and a one-line readout of the hovered or
  selected month. A card with its own source shows a short source and period line; the hot-spot cards repeat the shared
  one among their notes. The full source text is written into every PNG.
- Charts are linked: hovering a month highlights it in every chart; clicking sets `selection.month`, which the
  calendar uses too. Seasonality has no year of its own, so a click picks that month of the latest year.
- Not shown, because no payload provides them yet: day/night split and FRP distribution. They stay hidden (see "Only
  what works").

### Rainfall

Association only: nothing says or suggests that rain, or its lack, caused fires. The index is a "déficit de lluvia"
("rainfall deficit"), never "drought" in general.

- **Inspector**, after the hot-spot figures (also in the Reported view): "Lluvia" (mm) and "SPI-3 (3 meses)"
  (signed, two decimals; the clipped ends read "≤ −3" and "≥ +3") as two rows, the class in words under
  them, then a muted note when one applies: unstable (arid calendar month), too rare to size (from ±2.5), no SPI-3 for
  that calendar month, or no rainfall data (saying where the rainfall ends for a newer month). Classes: at or below
  −1.5 much less rain than usual, up to −1 less, between −1 and 1 near usual, from 1 more, from 1.5 much more. Source,
  rainfall period, reference, license, DOI and the payload's note go in "Fuente y método".
- **Dashboard:** one card directly under the monthly hot-spot series; both take the full grid row, so their months
  line up. It covers the months of the fire calendar only. One drawing, two panels, each with its own axis: monthly mm
  as bars (the water colour) and SPI-3 as a `--text` line over the −1 to 1 band (`--secondary`, the "normal" mark).
  Unstable months carry a hollow point; a month without data is a gap. Never drawn over the hot spots; hover, click
  and the chosen month are linked like the other charts; `CSV` and `PNG` as they have.
- No alert or ramp colour: SPI is read by position and words, never by colour alone.
- **States:** loading and error are said in the row and the card. When rainfall is not published (old export, or API
  404 / 503) neither is shown. One request per area.

### Compare areas and province ranking

The **Compare** tab, in the chart-card style (SA8.6; until 2026-12-26 at the end of the Dashboard). Its two parts use the
published province and department files, so the local API app shows one sentence saying they are not available. They
request data only once within 300 px of the viewport, at most 6 files at a time, cached; leaving the tab aborts.

- **Compare areas:** the current area plus up to 2 provinces or departments. A search box (accents and case ignored;
  arrows, Enter, Escape) adds one; chips show the areas and remove the added ones. Unit: hot spots or per 1,000 km²
  (`areas.json` area). All areas follow the page's series. Monthly: one panel per area on one shared value axis;
  dashed = estimated, hollow point = provisional. Yearly: one line per area over complete years; an incomplete year is
  a separate hollow mark on a shaded column, never joined as a total. An area is told apart by marker shape (circle,
  square, triangle) and colour, always with its name beside it. Both charts have `CSV` / `PNG`.
- **Maps:** the first card, one small map per area for the map's month, range or season: outline, the 0.1° cells of
  the Map tab in the accent ramp on one scale shared by all, the area's total in the chosen unit and a scale bar (each
  area is fitted to its box, so the bars differ). Side by side, or stacked when a map would be under 200 px wide. No
  base map, so `PNG` holds the whole drawing; `CSV` lists the cells.
- **URL:** `compare=id,id`, `area=<current area>` next to it and `unit=km2`; unknown ids are ignored; adding,
  removing and the unit push a history entry. A link with `compare` opens on the Compare tab. Without these parameters
  nothing changes.
- **Province ranking:** the 24 provinces for the chosen month or its year (switch): hot spots, per 1,000 km² (default
  order, descending) and "× mediana", the value over the province's own median (the app's baseline: complete years
  without the chosen one). Sortable header buttons with `aria-sort`; missing values are a dash and always last. A
  partial year is summed and said to be partial, with no ratio. The current province has an accent bar; choosing a
  province selects it and the table stays where it was. A province whose file fails is named, with "Reintentar".
- **Words:** counts depend on size, land cover and farming use. No "worst" or "best", no alert styling, no cause.
  The trend result (SA8.6) is one sentence in the compare card: no slopes, arrows or percentages.

### Burned area

MCD64A1 sits next to the hot spots, never on top of them or added to them (`/burned`).

- **Inspector:** its own block above the downloads: one row, "Área quemada", with the km² of the chosen month and the
  median of that calendar month; a status line when the month is partial, has no value or has no data yet; a short
  source and period line; and, among its notes, the median years and one sentence saying that it misses small fires and
  is not independent evidence.
- **Dashboard:** one full-width card under the hot-spot charts, with its own axis: monthly bars over the same months as
  the hot spots, linked like the other charts, with CSV and PNG. Months above 10 % unmapped are drawn lighter; months
  without a value (above 50 % unmapped, or not published) have no bar and a mark under the axis, so they never look
  like a zero, which is an empty bar.
- Neutral colours only (`--text`, `--muted`, `--accent` for the selection): no warning colours or icons.
- Km² with one decimal under 10 and none above; 0 is a real zero.
- Loading, error and "not published" are a line of text in both places.

### Calendar

- Labels never collide: when rows are short only every 2nd or 3rd month is labelled (from January); year labels
  stay at least their own width apart and the last year is kept; a year label cut by the pinned column or the edge
  of a sideways-scrolled grid is hidden. Row and column headers keep their full names.
- The tooltip is fixed to the window (above the cell, else below), so no scroll container clips it.
- On phones the grid scrolls sideways, the month labels stay pinned and the chosen month is brought into view by
  scrolling the grid only (no animation under reduced motion).

### Estimated values

Three cases, told apart by `estimateCase` (`web/src/state/monthStatus.ts`), each with its own inspector note:

- VIIRS-eq from MODIS (no VIIRS exists): the payload's note.
- VIIRS-eq from NOAA-20 / NOAA-21 moved to the S-NPP scale (S-NPP has no complete month): own note. The reported
  VIIRS figure is then that scaled count, so it is also marked "estimated" in the Reported view and in the monthly
  chart readout.
- MODIS-eq from VIIRS (no complete MODIS month): own note.

General texts (map legend, Dashboard total) say only "estimated".

## Surfaces

- No borders between regions. Page background `--bg`, with 8 px padding and 8 px between regions.
- Each panel is a `--surface` card with 8 px radius and 16 px padding.
- Texture (class `.tx`): in light, dots `radial-gradient(rgba(42,52,59,.09) .9px, transparent 1.3px)` at 5 × 5 px
  plus a diagonal shine `linear-gradient(135deg, rgba(255,255,255,.45) 0%, transparent 55%)`; in dark, none.

## Tokens

The values live in `web/src/theme/tokens.css` and `tokens.ts`; a test checks that they match. The names are those
of clima-ideas.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F1EEE6` | `#16212A` | Page background |
| `--surface` | `#F9F7F2` | `#1F2D37` | Cards and top bar |
| `--raised` | `#EFECE4` | `#2A3A46` | Neutral buttons, selected row |
| `--border` | `#DDD8CD` | `#3E505B` | Thin strokes inside charts |
| `--text` | `#2A343B` | `#ECE7DC` | Text |
| `--text-muted` | `#5F6468` | `#A3AEB4` | Secondary text |
| `--ctrl` | `#3E505B` | `#4D6372` | Primary control |
| `--on-ctrl` | `#F5F2EA` | `#ECE7DC` | Text on `--ctrl` |
| `--accent` | `#8EB8E5` | `#FDDA0D` | Current month, anomaly, selection, hot spot |
| `--secondary` | `#A4AF69` | `#A4AF69` | "Normal" band, climatology |
| `--casing` | `#2A343B` | `#16212A` | Outline of accent marks |
| `--water` | `#3A6E8F` | `#7FA9C6` | Rivers and lakes on the base map |
| `--relief-0` | `#A7AEAF` | `#4E5F6A` | Relief, low |
| `--relief-1` | `#77848A` | `#7D8D96` | Relief, medium |
| `--relief-2` | `#4A5A64` | `#B3BEC4` | Relief, high |
| `--relief-3` | `#2A343B` | `#ECE7DC` | Relief, peaks |

Spacing `--space-1..6` (4, 8, 12, 16, 24, 32 px); radii 4, 8, 12 px.

## Typography

IBM Plex Sans 400/500/600 for body and headings (14 px / 1.4; card titles 14 px / 600, page titles 16 px / 600; the inspector's figure
of the month and the Dashboard total are 28 px mono);
IBM Plex Mono 400/500 with tabular numerals only for numbers, dates and units (class `.num`). Counts always group
thousands, in both languages. Google Fonts in
`index.html`.

## Controls

- 44 px targets, 8 px radius, no border. Neutrals on `--raised`; primary on `--ctrl` with `--on-ctrl`. Selects and
  month inputs follow the same rule; selects draw their own chevron.
- Hover (only under `@media (hover: hover)`) and pressed states mix the fill toward `--text` (neutrals) or
  `--casing` (filled controls), which keeps AA. None on disabled controls. Only the way into them is animated
  (150 ms, off under reduced motion): selected states change at once.
- 18 px checkboxes with `accent-color: var(--ctrl)`; 40 px rows.
- Segmented controls: `--raised` container with 10 px radius, active button `--ctrl` with `--on-ctrl` text.
- Visible focus: 2 px ring in `--accent` with a 2 px offset and a `--casing` shadow filling the offset (the accent alone
  has 1.9:1 against the light surface). Calendar cells use a `--text` ring because the chosen month already wears the accent.
- Keyboard: drawing a polygon needs a pointer; the keyboard alternative is lat/lon + radius. The month stepper
  in the head row is the keyboard way to choose a month for the map and the pointer-selected charts.
- Accent marks on the map and charts carry a `--casing` outline.

## Drag handles

- Two handles: the right edge of the left panel and the top edge of the calendar, in the gaps between regions.
- Dragging below half of the panel's minimum (240 px and 120 px) closes it: the panel leaves the page and the tab
  order, and the center card takes the space. The handle stays on the edge and brings the panel back.
- Keyboard: arrows resize (16 px and 24 px), stopping at the minimum before closing; Page Up / Page Down take bigger
  steps; Home closes, End maximizes. Enter or double click closes the panel, or opens it at its last size.
  `aria-valuemin` is 0 and `aria-valuenow` is 0 when closed.
- Each size is stored in `localStorage` (`fire-calendar:left-width`, `fire-calendar:calendar-height`; 0 is closed), and the last open
  size next to it (`:open`);
  invalid or missing values fall back to the default. Narrow screens ignore a stored closed state.
- On wide screens the page itself never scrolls; only the panels do.

## Shared link

- `web/public/og-image.png` (1200 × 630, under 300 KB): title, one line of what it is and the real calendar of Córdoba
  in the dark theme, with source, period and series. In Spanish: a link has one image for both languages.
- It is a fixed picture. Redraw it from a static export with `node scripts/og-image.mjs <export folder>` (from `web/`).

## Narrow screens

On screens up to 800 px the header is in the flow (title left-aligned beside the flame, 12 px, one line at 390 px) and the left panel is a drawer. The cards stack below the map and
the page scrolls; there are no handles. The center card has a fixed height (70dvh) on the Map tab only: the
Dashboard takes its natural height, with no inner scroll. 16 px side margin and no horizontal scrolling.

## Ramps

- Calendar (count): single-hue sequential that grows in lightness, validated for color blindness (defined in
  SA0.4).
- Anomaly: diverging blue (less than the median) / orange (more), neutral `--raised` center.
- `--secondary` marks the "normal" band (p25–p75).
- ENSO phase (as in the mockup timeline): El Niño `--ctrl`, La Niña `--border`, Neutral `--bg`.
