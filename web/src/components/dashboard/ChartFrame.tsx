import { useEffect, useRef, useState, type ReactNode } from "react";
import { downloadCsv, downloadPng } from "../../charts/dashboard-export";
import { toCsv } from "../../charts/dashboard-scales";
import { format } from "../../i18n";
import { useNotes } from "../../state/notes";
import { useT } from "../../state/prefs";
import { NotesBody, NotesButton } from "../Notes";

export const CHART_HEIGHT = 240;

/** Source, period and series of a chart: the short localized line on screen, the full text in the PNG. */
export interface SourceLine {
  short: string;
  full: string;
  /** The Dashboard already shows this line once, at its top: the card repeats it only among its notes. */
  shared?: boolean;
}

interface Props {
  /** Stable id: test ids and file names. */
  id: string;
  title: string;
  source: SourceLine;
  /** Rows exactly as plotted; header names are data names, not translated. */
  csv: { header: string[]; rows: unknown[][] };
  legend?: ReactNode;
  note?: ReactNode;
  readout?: ReactNode;
  /** The stats answer for the chosen month is still loading: the chart shows the previous one, dimmed. */
  pending?: boolean;
  /** Takes the whole row of the grid, so that charts stacked under each other share their time axis. */
  wide?: boolean;
  /** Receives the measured width of the chart area. */
  children: (width: number) => ReactNode;
}

/** Card around one chart: title, source line, legend, the SVG, notes and the PNG / CSV buttons. */
export function ChartFrame({ id, title, source, csv, legend, note, readout, pending, wide, children }: Props) {
  const t = useT();
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [failed, setFailed] = useState(false);
  const notes = useNotes();

  useEffect(() => {
    const el = area.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const exportCsv = () => downloadCsv(toCsv(csv.header, csv.rows), `firecal-${id}.csv`);
  const exportPng = () => {
    const svg = area.current?.querySelector("svg");
    if (!svg) return;
    setFailed(false);
    downloadPng(svg, title, source.full, `firecal-${id}.png`).catch(() => setFailed(true));
  };

  const sourceLine = (
    <p className="dash-source muted num" data-testid={`chart-${id}-source`}>
      {source.short}
    </p>
  );

  return (
    <section className={["dash-chart", pending && "is-pending", wide && "is-wide"].filter(Boolean).join(" ")} aria-busy={pending || undefined} aria-labelledby={`dash-${id}-title`} data-testid={`chart-${id}`}>
      <header className="dash-chart-head">
        <h3 id={`dash-${id}-title`} className="dash-chart-title">
          {title}
        </h3>
        <div className="dash-export">
          {(note || source.shared) && <NotesButton state={notes} of={title} testId={`chart-${id}-notes`} />}
          <button
            type="button"
            className="btn"
            onClick={exportCsv}
            aria-label={format(t.dashboard.downloadCsv, { chart: title })}
            data-testid={`chart-${id}-csv`}
          >
            {t.dashboard.csv}
          </button>
          <button
            type="button"
            className="btn"
            onClick={exportPng}
            aria-label={format(t.dashboard.downloadPng, { chart: title })}
            data-testid={`chart-${id}-png`}
          >
            {t.dashboard.png}
          </button>
        </div>
      </header>
      {!source.shared && sourceLine}
      {legend}
      <div ref={area} className="dash-area">
        {children(width)}
      </div>
      <p className="dash-readout num" aria-live="off">
        {readout}
      </p>
      {(note || source.shared) && (
        <NotesBody state={notes}>
          {note}
          {source.shared && sourceLine}
        </NotesBody>
      )}
      {failed && (
        <p className="dash-error" role="alert">
          {t.dashboard.exportFailed}
        </p>
      )}
    </section>
  );
}

export interface LegendItem {
  label: string;
  /** CSS class of the swatch (see dashboard.css). */
  swatch: string;
  /** "point": a hollow circle, "dashed": a dashed line, instead of the default bar swatch. */
  kind?: "point" | "dashed";
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="dash-legend">
      {items.map((it) => (
        <li key={it.swatch}>
          <svg width="22" height="10" aria-hidden="true">
            {it.kind === "point" ? (
              <circle cx="11" cy="5" r="3.5" className={it.swatch} />
            ) : it.kind === "dashed" ? (
              <line x1="1" y1="5" x2="21" y2="5" className={it.swatch} />
            ) : (
              <rect x="0" y="0" width="22" height="10" rx="2" className={it.swatch} />
            )}
          </svg>
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}
