import { useMemo } from "react";
import { fitArea, type LonLat } from "../../charts/area-map";
import { format, formatNumber } from "../../i18n";
import type { ApiScale } from "../../api/types";
import { useAreaCells } from "../../state/areaCells";
import { inUnit, perArea, type Unit } from "../../state/compare";
import { usePrefs, useT } from "../../state/prefs";
import { useSelection } from "../../state/SelectionContext";
import { periodLabel } from "../periodLabel";
import { ChartFrame } from "./ChartFrame";
import { Marker, useSourceLine, useValueText, type ComparedArea } from "./CompareCharts";

const GAP = 16;
const HEAD = 44;
const BODY = 300;
const FOOT = 32;
/** Narrower than this, the maps go one under the other. */
const MIN_PANEL = 200;
/** Ramp of the map tab: opacity of the accent on a log scale. */
const opacity = (value: number, max: number) => 0.24 + 0.76 * (Math.log1p(value) / Math.log1p(max));

/** One small map per area for the map's month, range or season, all on one colour scale. */
export function CompareMaps({ areas, scale, unit }: { areas: ComparedArea[]; scale: ApiScale; unit: Unit }) {
  const t = useT();
  const c = t.areas.compare;
  const { lang } = usePrefs();
  const { state } = useSelection();
  const ids = useMemo(() => areas.map((a) => a.id), [areas]);
  const { data, loading, failed, retry } = useAreaCells(state, ids);
  const text = useValueText(unit);
  const source = useSourceLine(areas, scale);
  const max = useMemo(() => (data ?? []).reduce((m, d) => d.cells.reduce((n, x) => Math.max(n, x.value), m), 1), [data]);
  const period = periodLabel(t, state.mapPeriod, state.month, lang);
  const estimated = data?.some((d) => d.cells.some((x) => x.estimated));
  const span = (d: { period: { start: string; end: string } }) => (d.period.start === d.period.end ? d.period.start : `${d.period.start}/${d.period.end}`);
  const csv = {
    header: ["period", "area_id", "area", "series", "cell_lat", "cell_lon", "hot_spots", "estimated"],
    rows: (data ?? []).flatMap((d, i) => d.cells.map((x) => [span(d), areas[i].id, areas[i].label, scale, x.cell_lat, x.cell_lon, x.value, x.estimated])),
  };
  const totals = data?.map((d, i) => `${areas[i].label}: ${text(inUnit(d.total, unit, areas[i].areaKm2))}`).join("; ");

  return (
    <ChartFrame
      id="compare-maps"
      title={`${c.maps} · ${period}`}
      source={source}
      csv={csv}
      pending={loading && data !== null}
      legend={
        <ul className="dash-legend">
          <li>
            <span>{t.map.legendCells}</span>
            <span className="num">1</span>
            <span className="cmp-ramp" aria-hidden="true" />
            <span className="num" data-testid="compare-maps-max">{formatNumber(max, lang)}</span>
          </li>
          {estimated && <li className="muted">{t.map.legendEstimated}</li>}
        </ul>
      }
    >
      {(width) => {
        if (failed)
          return (
            <p role="alert">
              {t.map.error}{" "}
              <button type="button" className="btn" onClick={retry}>
                {t.areas.retry}
              </button>
            </p>
          );
        if (!data) return <p className="muted" role="status">{t.map.loading}</p>;
        const cols = (width - GAP * (data.length - 1)) / data.length >= MIN_PANEL ? data.length : 1;
        const w = (width - GAP * (cols - 1)) / cols;
        const row = HEAD + BODY + FOOT;
        const H = row * Math.ceil(data.length / cols);
        return (
          <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label={`${c.maps}, ${period}. ${totals}`} data-testid="compare-maps-svg">
            {data.map((d, i) => {
              const x0 = (i % cols) * (w + GAP);
              const y0 = Math.floor(i / cols) * row;
              const map = fitArea((d.outline ?? []) as unknown as LonLat[][], { x: x0 + 2, y: y0 + HEAD, width: w - 4, height: BODY });
              const value = inUnit(d.total, unit, areas[i].areaKm2);
              const chars = Math.max(4, Math.floor((w - 18) / 6.6));
              const label = areas[i].label;
              return (
                <g key={areas[i].id} data-testid={`compare-map-${areas[i].id}`} data-cells={d.cells.length}>
                  <Marker i={i} x={x0 + 6} y={y0 + 9} />
                  <text className="cmp-label" x={x0 + 17} y={y0 + 13}>
                    <title>{label}</title>
                    {label.length > chars ? `${label.slice(0, chars - 1).trimEnd()}…` : label}
                  </text>
                  <text className="cmp-value" x={x0 + 17} y={y0 + 31} data-per-area={perArea(d.total, areas[i].areaKm2) ?? undefined}>
                    {value === null ? c.noData : format(unit === "km2" ? c.valueKm2 : c.valueCount, { n: text(value) })}
                  </text>
                  {d.cells.map((q) => {
                    const r = map.cell(q.cell_lat, q.cell_lon);
                    return <rect key={`${q.cell_lat},${q.cell_lon}`} className="cmp-cell" {...r} fillOpacity={opacity(q.value, max)} strokeWidth={r.width > 5 ? 0.75 : 0.3} />;
                  })}
                  <path className="cmp-outline" d={map.outline} />
                  <path className="cmp-bar" d={`M${x0 + 2} ${y0 + HEAD + BODY + 12}v4h${map.bar.width}v-4`} />
                  <text className="d-tick" x={x0 + 8 + map.bar.width} y={y0 + HEAD + BODY + 17}>
                    {formatNumber(map.bar.km, lang)} km
                  </text>
                </g>
              );
            })}
          </svg>
        );
      }}
    </ChartFrame>
  );
}
