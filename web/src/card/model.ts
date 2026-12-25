// What the shareable card says (SA8.8), from data already on screen. Drawing is in draw.ts.
import type { CalendarPayload, StatsPayload } from "../api/types";
import { buildGrid, type CalendarGrid } from "../components/calendarModel";
import { format, periodMonths, type Messages } from "../i18n";
import { buildInspectorModel, formatCount, formatMonth, formatPercent, NO_VALUE } from "../state/inspectorModel";
import { earlyViirsEq, estimateCase, statusView } from "../state/monthStatus";
import type { UiScale } from "../state/selection";

export interface CardModel {
  project: string;
  area: string;
  month: string;
  /** "YYYY-MM" of the highlighted cell. */
  ym: string | null;
  countLabel: string;
  figures: { label: string; value: string }[];
  /** "estimated" and "provisional", in that order, when they apply to the month. */
  flags: string[];
  comparison: string[];
  heatmapTitle: string;
  grid: CalendarGrid;
  legendMax: string;
  noData: string;
  notes: string[];
  source: string;
  author: string;
  alt: string;
}

export interface CardInput {
  calendar: CalendarPayload;
  stats: StatsPayload;
  scale: UiScale;
  areaName: string;
  /** Boundaries are credited for provinces and departments. */
  boundaries: boolean;
  lang: string;
  t: Messages;
}

export function buildCardModel({ calendar, stats, scale, areaName, boundaries, lang, t }: CardInput): CardModel {
  const model = buildInspectorModel(calendar, stats, scale);
  const grid = buildGrid(calendar, stats);
  const column = scale === "modis_eq" ? "modis_eq" : "viirs_eq";
  const month = model.ref ? formatMonth(model.ref, lang) : t.inspector.noMonth;
  const status = statusView(model.row, scale, t);
  const estimate = estimateCase(scale, model.row);
  const flags = [estimate && t.card.estimated, status.provisional && t.card.provisional].filter((f): f is string => !!f);
  const scaleName = t.calendar.scaleLabel[calendar.scale];

  const figures = model.harmonized
    ? [{ label: "", value: formatCount(stats.anomaly.value ?? model.row?.[column], lang) }]
    : [
        { label: "MODIS", value: formatCount(model.reported?.modis, lang) },
        { label: "VIIRS", value: formatCount(model.reported?.viirs, lang) },
      ];
  const { median, pct_anomaly, percentile } = stats.anomaly;
  const comparison: string[] = [];
  if (model.harmonized && median !== null) {
    comparison.push(format(t.card.median, { median: formatCount(median, lang) }));
    if (percentile !== null) {
      comparison.push(
        pct_anomaly === null
          ? `p${Math.round(percentile)}`
          : format(t.card.versus, { pct: formatPercent(pct_anomaly, lang), p: Math.round(percentile) }),
      );
    }
  }

  const values = [...grid.cells.values()].filter((c) => c.value !== null);
  const estimatedMonths = values.some((c) => c.status === "estimated");
  const provisionalMonths = grid.hasProvisional;
  const notes: string[] = [];
  if (estimatedMonths && provisionalMonths) notes.push(t.card.mixed);
  else if (estimatedMonths) notes.push(t.card.onlyEstimated);
  else if (provisionalMonths) notes.push(t.card.onlyProvisional);
  if (status.drift) notes.push(t.card.drift);
  if (model.row && earlyViirsEq(scale, model.row.viirs_eq_status, model.row.year, model.row.month)) notes.push(t.card.earlyViirs);

  const period = periodMonths(stats.meta.period);
  const source = [
    format(t.card.source, { ...period, calibration: stats.meta.calibration_version ?? NO_VALUE }),
    boundaries ? t.card.boundaries : "",
  ].filter(Boolean).join(" · "); // prettier-ignore

  const countLabel = model.harmonized ? format(t.card.count, { scale: scaleName }) : t.card.reported;
  const from = grid.years[0] ?? "";
  const to = grid.years[grid.years.length - 1] ?? "";
  const figureText = figures.map((f) => (f.label ? `${f.label} ${f.value}` : f.value)).join(", ");
  return {
    project: format(t.card.project, { event: t.app.event }),
    area: areaName,
    month,
    ym: model.ref ? `${model.ref.year}-${String(model.ref.month).padStart(2, "0")}` : null,
    countLabel,
    figures,
    flags,
    comparison,
    heatmapTitle: format(t.card.heatmap, { from, to, scale: scaleName }),
    grid,
    legendMax: format(t.card.legendMax, { max: formatCount(grid.max, lang) }),
    noData: t.card.noData,
    notes,
    source,
    author: `${format(t.card.author, { author: t.app.author })} · ${t.card.retrospective}`,
    alt: format(t.card.alt, {
      area: areaName,
      month,
      figure: `${countLabel}: ${figureText}${flags.length ? ` (${flags.join(", ")})` : ""}`,
      comparison: comparison.length ? `${comparison.join(". ")}. ` : "",
      from,
      to,
    }),
  };
}
