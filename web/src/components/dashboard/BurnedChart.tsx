import { useMemo, type PointerEvent } from "react";
import { useBurned, type BurnedPayload } from "../../api/burned";
import type { CalendarPayload } from "../../api/types";
import { linear, monthKey, niceMax, niceTicks } from "../../charts/dashboard-scales";
import { format } from "../../i18n";
import { burnedMonth, formatKm2, formatShare, type BurnedMonth } from "../../state/burnedModel";
import { usePrefs, useT } from "../../state/prefs";
import { toRequest } from "../../state/selection";
import { useSelection } from "../../state/SelectionContext";
import { MARGIN, XLabel, YAxis } from "./Axes";
import { CHART_HEIGHT, ChartFrame, Legend, type LegendItem } from "./ChartFrame";
import { useMonthLink } from "./link";

interface Point extends BurnedMonth {
  key: string;
  year: number;
  month: number;
  index: number;
}

/** The months of the hot-spot charts, so both share the time axis; later ones have no data yet. */
function points(p: BurnedPayload, cal: CalendarPayload): Point[] {
  return cal.months
    .map((m) => {
      const key = monthKey(m.year, m.month);
      return { ...burnedMonth(p, key), key, year: m.year, month: m.month, index: m.year * 12 + m.month - 1 };
    })
    .sort((a, b) => a.index - b.index);
}

/** Burned area per month (SA8.7), on its own axis: never drawn over the hot spots or added to them. */
export function BurnedChart({ cal }: { cal: CalendarPayload }) {
  const t = useT();
  const d = t.burned;
  const { state } = useSelection();
  const data = useBurned(toRequest(state));

  if (data.status === "ready" && data.payload.land_km2) return <Bars payload={data.payload} cal={cal} />;
  const text =
    data.status === "loading" ? d.loading : data.status === "error" ? d.error : data.status === "unpublished" ? d.unpublished : d.noLand;
  return (
    <section className="dash-chart" aria-labelledby="dash-burned-title" data-testid="chart-burned">
      <h3 id="dash-burned-title" className="dash-chart-title">
        {d.chartTitle}
      </h3>
      <p className={data.status === "error" ? "dash-error" : "dash-note muted"} data-testid="burned-chart-status">
        {text}
      </p>
    </section>
  );
}

function Bars({ payload, cal }: { payload: BurnedPayload; cal: CalendarPayload }) {
  const t = useT();
  const d = t.burned;
  const { lang } = usePrefs();
  const link = useMonthLink();
  const series = useMemo(() => points(payload, cal), [payload, cal]);
  const note = lang === "es" ? payload.meta.note_es : payload.meta.note_en;
  const short = format(d.source, { start: payload.period.start, end: payload.period.end, years: payload.meta.median_years });
  const source = { short, full: `${payload.meta.source} · doi:${payload.meta.doi} · ${short}. ${note}` };

  const csv = {
    header: ["month", "burned_km2", "unmapped_share", "flag"],
    rows: series.map((p) => [p.key, p.km2, p.unmapped, p.state === "ok" ? "" : p.state]),
  };
  const gap = (p: Point) => p.km2 === null;
  const legend: LegendItem[] = [{ label: d.bars, swatch: "sw-bar" }];
  if (series.some((p) => p.state === "partial")) legend.push({ label: d.partialLegend, swatch: "sw-bar-partial" });
  if (series.some(gap)) legend.push({ label: d.gapLegend, swatch: "sw-burned-gap" });

  const describe = (p: Point): string => {
    const value = p.km2 === null ? "" : `${formatKm2(p.km2, lang)} km²`;
    const extra =
      p.state === "not_yet"
        ? d.readoutNotYet
        : p.state === "no_data"
          ? d.readoutNoData
          : p.state === "no_value"
            ? format(d.readoutNoValue, { pct: formatShare(p.unmapped ?? 0, lang) })
            : p.state === "partial"
              ? format(d.readoutPartial, { pct: formatShare(p.unmapped ?? 0, lang) })
              : "";
    return [p.key, value, extra].filter(Boolean).join(" · ");
  };
  const at = (year: number, month: number) => series.find((p) => p.year === year && p.month === month);
  const hovered = link.hover?.year != null && link.hover.month !== null ? at(link.hover.year, link.hover.month) : undefined;
  const sel = link.selected ? at(link.selected.year, link.selected.month) : undefined;
  const shown = hovered ?? (link.hover ? undefined : sel);

  return (
    <ChartFrame
      id="burned"
      title={d.chartTitle}
      source={source}
      csv={csv}
      legend={<Legend items={legend} />}
      readout={shown ? describe(shown) : undefined}
      note={
        <p className="dash-note muted" data-testid="burned-note">
          {note}
        </p>
      }
    >
      {(width) => {
        const H = CHART_HEIGHT;
        const first = series[0]?.index ?? 0;
        const last = series[series.length - 1]?.index ?? 0;
        const slot = (width - MARGIN.l - MARGIN.r) / Math.max(last - first + 1, 1);
        const x = (index: number) => MARGIN.l + (index - first) * slot;
        const ymax = niceMax(Math.max(4, ...series.map((p) => p.km2 ?? 0)));
        const y = linear([0, ymax], [H - MARGIN.b, MARGIN.t]);
        const bw = Math.max(1, slot * 0.8);
        // A year is labelled at its January, so a partial first year does not collide with the next one.
        const years = [...new Set(series.map((p) => p.year))].filter((yr) => yr * 12 >= first);
        const every = Math.max(1, Math.ceil((years.length * 44) / (width - MARGIN.l - MARGIN.r)));
        const onMove = (e: PointerEvent<SVGSVGElement>) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          const i = Math.min(series.length - 1, Math.max(0, Math.floor((px - MARGIN.l) / slot)));
          if (series[i]) link.setHover({ year: series[i].year, month: series[i].month });
        };
        return (
          <svg
            width={width}
            height={H}
            viewBox={`0 0 ${width} ${H}`}
            role="img"
            aria-label={d.chartTitle}
            onPointerMove={onMove}
            onPointerLeave={() => link.setHover(null)}
            onClick={() => hovered && link.select(hovered.key)}
            data-testid="burned-svg"
          >
            <YAxis ticks={niceTicks(0, ymax, 4)} y={y} width={width} />
            {years.map((yr, i) =>
              i % every === 0 ? <XLabel key={yr} x={x(yr * 12)} y={H - 8} text={String(yr)} /> : null,
            )}
            {link.hover && link.hover.year !== null && link.hover.month === null && (
              <rect className="d-year-hover" x={x(link.hover.year * 12)} width={Math.max(1, slot * 12)} y={MARGIN.t} height={H - MARGIN.t - MARGIN.b} />
            )}
            {link.hover && link.hover.year === null &&
              series
                .filter((p) => p.month === link.hover!.month)
                .map((p) => <line key={p.key} className="d-hover-tick" x1={x(p.index) + slot / 2} x2={x(p.index) + slot / 2} y1={MARGIN.t} y2={H - MARGIN.b} />)}
            {/* A caret for the chosen month and a thin dashed line under the pointer: a full line would read as a bar. */}
            {sel && <path className="d-burned-caret" data-month={sel.key} d={`M${x(sel.index) + slot / 2 - 5} 2h10l-5 8z`} />}
            {hovered && (
              <line className="d-hover" x1={x(hovered.index) + slot / 2} x2={x(hovered.index) + slot / 2} y1={MARGIN.t} y2={H - MARGIN.b} />
            )}
            {series.map((p) =>
              p.km2 === null ? (
                // Under the axis: a month without a value must not look like a zero.
                <rect key={p.key} className="d-burned-gap" data-month={p.key} x={x(p.index)} y={H - MARGIN.b + 1} width={Math.max(2, slot)} height={4} />
              ) : (
                <rect
                  key={p.key}
                  className={`d-bar${p.state === "partial" ? " d-bar-partial" : ""}${p === shown ? " d-burned-active" : ""}`}
                  data-month={p.key}
                  x={x(p.index) + (slot - bw) / 2}
                  y={y(p.km2)}
                  width={bw}
                  height={Math.max(0, y(0) - y(p.km2))}
                />
              ),
            )}
          </svg>
        );
      }}
    </ChartFrame>
  );
}
