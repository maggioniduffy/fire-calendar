import { useMemo, useState, type PointerEvent } from "react";
import type { ApiScale, CalendarPayload } from "../../api/types";
import { linear, niceTicks } from "../../charts/dashboard-scales";
import { format, formatNumber, periodMonths } from "../../i18n";
import { compareMonths, compareYears, inUnit, perArea, type Unit } from "../../state/compare";
import { usePrefs, useT } from "../../state/prefs";
import { useSelection } from "../../state/SelectionContext";
import { MARGIN, XLabel } from "./Axes";
import { ChartFrame, type SourceLine } from "./ChartFrame";

export interface ComparedArea {
  id: string;
  label: string;
  areaKm2: number;
  cal: CalendarPayload;
}

/** Identity of an area: marker shape and colour, always next to its name. */
export function Marker({ i, x, y, hollow = false, r = 4 }: { i: number; x: number; y: number; hollow?: boolean; r?: number }) {
  const cls = `cmp-mark cmp-s${i}${hollow ? " cmp-hollow" : ""}`;
  if (i === 0) return <circle className={cls} cx={x} cy={y} r={r} />;
  if (i === 1) return <rect className={cls} x={x - r * 0.9} y={y - r * 0.9} width={r * 1.8} height={r * 1.8} />;
  return <path className={cls} d={`M${x} ${y - r * 1.2}L${x + r * 1.15} ${y + r * 0.85}L${x - r * 1.15} ${y + r * 0.85}Z`} />;
}

function AreaLegend({ areas, notes }: { areas: ComparedArea[]; notes: string[] }) {
  return (
    <ul className="dash-legend">
      {areas.map((a, i) => (
        <li key={a.id}>
          <svg width="12" height="12" aria-hidden="true">
            <Marker i={i} x={6} y={6} />
          </svg>
          <span>{a.label}</span>
        </li>
      ))}
      {notes.map((n) => (
        <li key={n} className="muted">
          {n}
        </li>
      ))}
    </ul>
  );
}

/** Value axis with as many decimals as its step needs (per-1,000-km2 values are often below 1). */
function ValueAxis({ ticks, y, width, right }: { ticks: number[]; y: (v: number) => number; width: number; right: number }) {
  const { lang } = usePrefs();
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
  const digits = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
  return (
    <g>
      {ticks.map((v) => (
        <g key={v}>
          <line className="d-grid" x1={MARGIN.l} x2={width - right} y1={y(v)} y2={y(v)} />
          <text className="d-tick" x={MARGIN.l - 6} y={y(v)} textAnchor="end" dominantBaseline="middle">
            {formatNumber(v, lang, digits)}
          </text>
        </g>
      ))}
    </g>
  );
}

export const useValueText = (unit: Unit) => {
  const { lang } = usePrefs();
  const t = useT();
  const digits = unit === "km2" ? 2 : 0;
  return (v: number | null) => (v === null ? t.areas.compare.noData : new Intl.NumberFormat(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: "always" }).format(v));
};

export function useSourceLine(areas: ComparedArea[], scale: ApiScale): SourceLine {
  const t = useT();
  const meta = areas[0].cal.meta;
  const name = t.dashboard.seriesNames[scale];
  return {
    short: `${format(t.shortSource, periodMonths(meta.period))} · ${format(t.dashboard.seriesLine, { name })}`,
    full: format(t.areas.source, { source: `${meta.source} (${meta.period.replace("/", " – ")})`, series: name }),
  };
}

const PANEL = 120;
const HEAD = 24;

/** One panel per area on one shared value scale; dashed = estimated, hollow point = provisional. */
export function CompareMonthly({ areas, scale, unit }: { areas: ComparedArea[]; scale: ApiScale; unit: Unit }) {
  const t = useT();
  const c = t.areas.compare;
  const { state, dispatch } = useSelection();
  const [hover, setHover] = useState<string | null>(null);
  const text = useValueText(unit);
  const source = useSourceLine(areas, scale);
  const series = useMemo(
    () => areas.map((a) => compareMonths(a.cal, scale).map((m) => ({ ...m, value: inUnit(m.count, unit, a.areaKm2) }))),
    [areas, scale, unit],
  );
  const all = series.flat();
  const shownKey = hover ?? state.month;
  const readout = shownKey ? (
    <span data-testid="compare-month-readout">
      {shownKey}
      {areas.map((a, i) => {
        const m = series[i].find((p) => p.key === shownKey);
        const flags = [m?.value != null && m.status === "estimated" ? c.estimatedShort : "", m?.value != null && m.provisional ? c.provisionalShort : ""].filter(Boolean);
        return (
          <span key={a.id} className="cmp-read">
            {a.label}: {text(m?.value ?? null)}
            {flags.length ? ` (${flags.join(", ")})` : ""}
          </span>
        );
      })}
    </span>
  ) : undefined;
  const csv = {
    header: ["month", "area_id", "area", "series", "hot_spots", "area_km2", "hot_spots_per_1000_km2", "status", "provisional"],
    rows: areas.flatMap((a, i) => series[i].map((m) => [m.key, a.id, a.label, scale, m.count, a.areaKm2, perArea(m.count, a.areaKm2), m.status, m.provisional])),
  };

  return (
    <ChartFrame
      id="compare-monthly"
      title={`${c.monthly} · ${unit === "km2" ? c.km2 : c.count}`}
      source={source}
      csv={csv}
      readout={readout}
      legend={<AreaLegend areas={areas} notes={[c.estimated, c.provisional]} />}
    >
      {(width) => {
        const H = areas.length * (PANEL + HEAD) + MARGIN.b;
        const idx = all.map((p) => p.index);
        const x = linear([Math.min(...idx), Math.max(...idx)], [MARGIN.l, width - MARGIN.r]);
        const max = Math.max(0, ...all.map((p) => p.value ?? 0)) || 1;
        const ticks = niceTicks(0, max, 3);
        const years = [...new Set(all.map((p) => p.year))].sort();
        const every = Math.max(1, Math.ceil((years.length * 44) / (width - MARGIN.l - MARGIN.r)));
        const nearest = (e: PointerEvent<SVGSVGElement>) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          return series[0].reduce((best, p) => (Math.abs(x(p.index) - px) < Math.abs(x(best.index) - px) ? p : best), series[0][0]).key;
        };
        const mark = all.find((p) => p.key === shownKey);
        return (
          <svg
            width={width}
            height={H}
            viewBox={`0 0 ${width} ${H}`}
            role="img"
            aria-label={`${c.monthly}: ${areas.map((a) => a.label).join(", ")}`}
            onPointerMove={(e) => setHover(nearest(e))}
            onPointerLeave={() => setHover(null)}
            onClick={(e) => dispatch({ type: "setMonth", month: nearest(e as unknown as PointerEvent<SVGSVGElement>) })}
            data-testid="compare-monthly-svg"
          >
            {areas.map((a, i) => {
              const top = i * (PANEL + HEAD) + HEAD;
              const y = linear([0, ticks[ticks.length - 1]], [top + PANEL - 4, top + 4]);
              const points = series[i];
              // One path per style: each segment takes the style of the month it arrives at.
              let solid = "";
              let dashed = "";
              for (let k = 1; k < points.length; k++) {
                const [p, q] = [points[k - 1], points[k]];
                if (p.value === null || q.value === null) continue;
                const seg = `M${x(p.index)} ${y(p.value)}L${x(q.index)} ${y(q.value)}`;
                if (q.status === "estimated") dashed += seg;
                else solid += seg;
              }
              return (
                <g key={a.id} data-testid={`compare-panel-${a.id}`}>
                  <Marker i={i} x={MARGIN.l + 5} y={top - 9} />
                  <text className="cmp-label" x={MARGIN.l + 15} y={top - 5}>
                    {a.label}
                  </text>
                  <ValueAxis ticks={ticks} y={y} width={width} right={MARGIN.r} />
                  <path className={`d-line cmp-line cmp-s${i}`} d={solid} />
                  <path className={`d-line cmp-line cmp-s${i} d-dashed`} d={dashed} data-testid="compare-estimated" />
                  {points
                    .filter((p) => p.provisional && p.value !== null)
                    .map((p) => (
                      <circle key={p.key} className="d-point-provisional" data-month={p.key} cx={x(p.index)} cy={y(p.value!)} r={3} />
                    ))}
                </g>
              );
            })}
            {mark && <line className="d-hover" x1={x(mark.index)} x2={x(mark.index)} y1={HEAD} y2={H - MARGIN.b} />}
            {years.map((yr, i) =>
              i % every === 0 ? <XLabel key={yr} x={x(yr * 12)} y={H - 8} text={String(yr)} anchor={i === 0 ? "start" : "middle"} /> : null,
            )}
          </svg>
        );
      }}
    </ChartFrame>
  );
}

/** Annual totals of complete years as lines; incomplete years are separate hollow marks. */
export function CompareYearly({ areas, scale, unit }: { areas: ComparedArea[]; scale: ApiScale; unit: Unit }) {
  const t = useT();
  const c = t.areas.compare;
  const { state } = useSelection();
  const [hover, setHover] = useState<number | null>(null);
  const text = useValueText(unit);
  const source = useSourceLine(areas, scale);
  const series = useMemo(
    () => areas.map((a) => compareYears(a.cal, scale).map((r) => ({ ...r, value: inUnit(r.count, unit, a.areaKm2) }))),
    [areas, scale, unit],
  );
  const years = [...new Set(series.flat().map((r) => r.year))].sort();
  const incomplete = new Set(series.flat().filter((r) => !r.complete).map((r) => r.year));
  const shownYear = hover ?? (state.month ? Number(state.month.slice(0, 4)) : null);
  const readout = shownYear ? (
    <span data-testid="compare-year-readout">
      {shownYear}
      {areas.map((a, i) => {
        const r = series[i].find((p) => p.year === shownYear);
        const flags = r
          ? [
              !r.complete ? format(c.incompleteShort, { n: r.nMonths }) : "",
              r.estimatedMonths ? format(c.estimatedMonths, { n: r.estimatedMonths }) : "",
              r.provisionalMonths ? c.provisionalShort : "",
            ].filter(Boolean)
          : [];
        return (
          <span key={a.id} className="cmp-read">
            {a.label}: {text(r?.value ?? null)}
            {flags.length ? ` (${flags.join("; ")})` : ""}
          </span>
        );
      })}
    </span>
  ) : undefined;
  const csv = {
    header: ["year", "area_id", "area", "series", "hot_spots", "area_km2", "hot_spots_per_1000_km2", "n_months", "complete", "estimated_months", "provisional_months"],
    rows: areas.flatMap((a, i) =>
      series[i].map((r) => [r.year, a.id, a.label, scale, r.count, a.areaKm2, perArea(r.count, a.areaKm2), r.nMonths, r.complete, r.estimatedMonths, r.provisionalMonths]),
    ),
  };

  return (
    <ChartFrame
      id="compare-yearly"
      title={`${c.yearly} · ${unit === "km2" ? c.km2 : c.count}`}
      source={source}
      csv={csv}
      readout={readout}
      legend={<AreaLegend areas={areas} notes={[c.estimated, ...(incomplete.size ? [c.incomplete] : [])]} />}
    >
      {(width) => {
        const H = 260;
        const right = Math.min(150, Math.round(width * 0.3));
        const slot = (width - MARGIN.l - right) / Math.max(years.length, 1);
        const x = (year: number) => MARGIN.l + (years.indexOf(year) + 0.5) * slot;
        const max = Math.max(0, ...series.flat().map((r) => r.value ?? 0)) || 1;
        const ticks = niceTicks(0, max, 4);
        const y = linear([0, ticks[ticks.length - 1]], [H - MARGIN.b, MARGIN.t]);
        const every = Math.max(1, Math.ceil(36 / slot));
        // Direct labels at the right end, pushed apart so they never overlap.
        const ends = series
          .map((s, i) => ({ i, value: [...s].reverse().find((r) => r.complete && r.value !== null)?.value ?? 0 }))
          .sort((a, b) => b.value - a.value);
        const labelY = new Map<number, number>();
        let floor = MARGIN.t;
        for (const e of ends) {
          const at = Math.min(Math.max(y(e.value), floor), H - MARGIN.b - (ends.length - 1 - labelY.size) * 15);
          labelY.set(e.i, at);
          floor = at + 15;
        }
        const chars = Math.max(4, Math.floor((right - 18) / 6.4));
        const short = (s: string) => (s.length > chars ? `${s.slice(0, chars - 1).trimEnd()}…` : s);
        return (
          <svg
            width={width}
            height={H}
            viewBox={`0 0 ${width} ${H}`}
            role="img"
            aria-label={`${c.yearly}: ${areas.map((a) => a.label).join(", ")}`}
            onPointerLeave={() => setHover(null)}
            data-testid="compare-yearly-svg"
          >
            {[...incomplete].map((yr) => (
              <rect key={yr} className="cmp-incomplete" data-year={yr} x={x(yr) - slot / 2} y={MARGIN.t} width={slot} height={H - MARGIN.t - MARGIN.b} />
            ))}
            <ValueAxis ticks={ticks} y={y} width={width} right={right} />
            {series.map((s, i) => (
              <g key={areas[i].id} data-testid={`compare-year-series-${areas[i].id}`}>
                {s.slice(1).map((r, k) => {
                  const p = s[k];
                  if (!p.complete || !r.complete || p.value === null || r.value === null) return null;
                  return (
                    <path
                      key={r.year}
                      className={`d-line cmp-line cmp-s${i}${r.estimatedMonths ? " d-dashed" : ""}`}
                      d={`M${x(p.year)} ${y(p.value)}L${x(r.year)} ${y(r.value)}`}
                    />
                  );
                })}
                {s.map((r) =>
                  r.value === null || !r.nMonths ? null : (
                    <g key={r.year} data-year={r.year} data-complete={r.complete}>
                      <Marker i={i} x={x(r.year)} y={y(r.value)} hollow={!r.complete} r={Math.max(2.5, Math.min(4, slot / 3))} />
                    </g>
                  ),
                )}
                <Marker i={i} x={width - right + 8} y={labelY.get(i)!} />
                <text className="cmp-label" x={width - right + 16} y={labelY.get(i)!} dominantBaseline="middle">
                  <title>{areas[i].label}</title>
                  {short(areas[i].label)}
                </text>
              </g>
            ))}
            {years.map((yr, i) => (
              <g key={yr}>
                <rect className="d-hit" x={x(yr) - slot / 2} y={MARGIN.t} width={slot} height={H - MARGIN.t - MARGIN.b} onPointerEnter={() => setHover(yr)} />
                {i % every === 0 && <XLabel x={x(yr)} y={H - 8} text={String(yr)} />}
              </g>
            ))}
          </svg>
        );
      }}
    </ChartFrame>
  );
}
