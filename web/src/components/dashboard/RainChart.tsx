import { useMemo, type MouseEvent } from "react";
import type { CalendarPayload, RainPayload } from "../../api/types";
import { linear, monthlySeries, niceMax, niceTicks } from "../../charts/dashboard-scales";
import { format } from "../../i18n";
import { usePrefs, useT } from "../../state/prefs";
import { formatSpi, rainAt, spiClass, SPI_CLIP } from "../../state/rain";
import type { RainState } from "../../state/RainContext";
import { MARGIN, XLabel, YAxis, useNumberFormat } from "./Axes";
import { ChartFrame, Legend, type LegendItem } from "./ChartFrame";
import { linePaths, useMonthLink } from "./link";

/** Two panels in one drawing: millimetres above, SPI-3 below, each on its own axis, sharing the months. */
const HEIGHT = 300;
const MM = { top: 22, bottom: 138 };
const SPI = { top: 166, bottom: HEIGHT - MARGIN.b };

/** Monthly rainfall and SPI-3 under the hot-spot series, over the same months; never drawn on top of it. */
export function RainChart({ cal, rain }: { cal: CalendarPayload; rain: RainState }) {
  const t = useT();
  if (rain.status === "unavailable") return null;
  if (rain.status !== "ready") {
    return (
      <section className="dash-chart is-wide" data-testid="chart-rain-status">
        <h3 className="dash-chart-title">{t.rain.chart.title}</h3>
        <p className={rain.status === "error" ? "field-error" : "muted"}>{rain.status === "error" ? t.rain.error : t.rain.loading}</p>
      </section>
    );
  }
  return <Chart cal={cal} rain={rain.rain} />;
}

function Chart({ cal, rain }: { cal: CalendarPayload; rain: RainPayload }) {
  const t = useT();
  const { lang } = usePrefs();
  const fmt = useNumberFormat();
  const link = useMonthLink();
  const d = t.rain.chart;
  // The months of the fire calendar, so that this chart lines up with the hot-spot series above it.
  const rows = useMemo(
    () => monthlySeries(cal).map((p) => ({ key: p.key, year: p.year, month: p.month, index: p.index, ...rainAt(rain, p.year, p.month) })),
    [cal, rain],
  );
  const hasArid = rows.some((r) => r.arid && r.spi3 !== null);
  const afterEnd = rows.some((r) => r.afterEnd);

  const source = {
    short: format(d.short, { start: rain.period.start, end: rain.period.end, reference: rain.meta.reference, license: rain.meta.license }),
    full: `${t.rain.source}: ${rain.meta.source} · ${rain.period.start} – ${rain.period.end} · ${t.rain.reference} ${rain.meta.reference} · ${rain.meta.license} · DOI ${rain.meta.doi}. ${lang === "en" ? rain.meta.note_en : rain.meta.note_es}`,
  };
  const csv = {
    header: ["month", "rain_mm", "spi3", "spi3_unstable"],
    rows: rows.map((r) => [r.key, r.mm, r.spi3, r.spi3 === null ? null : r.arid]),
  };

  const legend: LegendItem[] = [
    { label: d.bars, swatch: "sw-rain" },
    { label: d.line, swatch: "sw-harmonized" },
    { label: d.band, swatch: "sw-normal" },
  ];
  if (hasArid) legend.push({ label: d.arid, swatch: "sw-provisional", kind: "point" });

  const at = (p: { year: number; month: number } | null | undefined) => (p ? rows.find((r) => r.year === p.year && r.month === p.month) : undefined);
  const hovered = link.hover?.year != null && link.hover.month !== null ? at({ year: link.hover.year, month: link.hover.month }) : undefined;
  const sel = at(link.selected);
  const shown = hovered ?? (link.hover ? undefined : sel);
  const readout = shown ? (
    <>
      {format(d.readout, {
        month: shown.key,
        mm: shown.mm === null ? d.noValue : fmt(shown.mm),
        spi: shown.spi3 === null ? d.noValue : formatSpi(shown.spi3, lang),
      })}
      {shown.spi3 !== null ? ` (${t.rain.classes[spiClass(shown.spi3)]})` : ""}
    </>
  ) : undefined;

  return (
    <ChartFrame
      id="rain"
      wide
      title={d.title}
      source={source}
      csv={csv}
      legend={<Legend items={legend} />}
      readout={readout}
      note={
        <>
          {afterEnd && (
            <p className="dash-note muted" data-testid="rain-until">
              {format(d.until, { end: rain.period.end })}
            </p>
          )}
          <p className="dash-note muted">{lang === "en" ? rain.meta.note_en : rain.meta.note_es}</p>
        </>
      }
    >
      {(width) => {
        const idx = rows.map((r) => r.index);
        const first = Math.min(...idx);
        const last = Math.max(...idx);
        const x = linear([first, last], [MARGIN.l, width - MARGIN.r]);
        const mmMax = niceMax(Math.max(0, ...rows.map((r) => r.mm ?? 0)));
        const yMm = linear([0, mmMax], [MM.bottom, MM.top]);
        const ySpi = linear([-SPI_CLIP, SPI_CLIP], [SPI.bottom, SPI.top]);
        const bw = Math.max(1, ((width - MARGIN.l - MARGIN.r) / (last - first + 1)) * 0.8);
        const pts = rows.map((r) => (r.spi3 === null ? null : { x: x(r.index), y: ySpi(r.spi3) }));
        const years = [...new Set(rows.map((r) => r.year))];
        const every = Math.max(1, Math.ceil((years.length * 44) / (width - MARGIN.l - MARGIN.r)));
        // The month under the pointer, from the event itself: a tap chooses it even without a previous move.
        const nearest = (e: MouseEvent<SVGSVGElement>) => {
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          let best = rows[0];
          for (const r of rows) if (Math.abs(x(r.index) - px) < Math.abs(x(best.index) - px)) best = r;
          return best;
        };
        const emphasis = (r: (typeof rows)[number]) =>
          hovered?.key === r.key ||
          (link.hover !== null && link.hover.year === null && link.hover.month === r.month) ||
          (link.hover !== null && link.hover.year === r.year && link.hover.month === null);
        const marker = (r: (typeof rows)[number] | undefined, cls: string) =>
          r && (
            <g data-testid={`rain-marker-${cls}`} data-month={r.key}>
              {cls === "d-sel" && <line className="d-sel-casing" x1={x(r.index)} x2={x(r.index)} y1={MM.top} y2={SPI.bottom} />}
              <line className={cls} x1={x(r.index)} x2={x(r.index)} y1={MM.top} y2={SPI.bottom} />
            </g>
          );
        return (
          <svg
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            role="img"
            aria-label={d.label}
            onPointerMove={(e) => {
              const { year, month } = nearest(e);
              link.setHover({ year, month });
            }}
            onPointerLeave={() => link.setHover(null)}
            onClick={(e) => link.select(nearest(e).key)}
            data-testid="rain-svg"
          >
            <rect className="d-band-normal" x={MARGIN.l} width={width - MARGIN.l - MARGIN.r} y={ySpi(1)} height={ySpi(-1) - ySpi(1)} />
            <YAxis ticks={niceTicks(0, mmMax, 3).filter((v) => v <= mmMax)} y={yMm} width={width} />
            <YAxis ticks={[-3, -1, 1, 3]} y={ySpi} width={width} />
            <text className="d-tick" x={MARGIN.l} y={MM.top - 10}>
              {d.mmAxis}
            </text>
            <text className="d-tick" x={MARGIN.l} y={SPI.top - 10}>
              {d.spiAxis}
            </text>
            <line className="d-zero" x1={MARGIN.l} x2={width - MARGIN.r} y1={ySpi(0)} y2={ySpi(0)} />
            {marker(sel, "d-sel")}
            {rows.map(
              (r) =>
                r.mm !== null && (
                  <rect
                    key={r.key}
                    data-month={r.key}
                    className={`d-rain${emphasis(r) ? " d-emph" : ""}`}
                    x={x(r.index) - bw / 2}
                    y={yMm(r.mm)}
                    width={bw}
                    height={Math.max(0, MM.bottom - yMm(r.mm))}
                  />
                ),
            )}
            {linePaths(pts).map((path) => (
              <path key={path.slice(0, 40)} className="d-line d-line-harm" d={path} />
            ))}
            {rows.map(
              (r) =>
                r.arid &&
                r.spi3 !== null && <circle key={`a${r.key}`} className="d-point-provisional" data-month={r.key} cx={x(r.index)} cy={ySpi(r.spi3)} r={3} />,
            )}
            {sel && sel.spi3 !== null && <circle className="d-dot-latest" cx={x(sel.index)} cy={ySpi(sel.spi3)} r={4} />}
            {marker(hovered, "d-hover")}
            {years.map((year, i) =>
              i % every === 0 && x(year * 12) >= MARGIN.l - 1 ? (
                <XLabel key={year} x={x(year * 12)} y={HEIGHT - 8} text={String(year)} anchor={i === 0 ? "start" : "middle"} />
              ) : null,
            )}
          </svg>
        );
      }}
    </ChartFrame>
  );
}
