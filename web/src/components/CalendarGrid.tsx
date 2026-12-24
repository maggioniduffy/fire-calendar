import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { EnsoBlock } from "../api/types";
import type { MapPeriod } from "../state/selection";
import { divergingColor, sequentialColor } from "../charts/scales";
import { format, formatNumber } from "../i18n";
import { earlyViirsEq, statusView } from "../state/monthStatus";
import { usePrefs, useT } from "../state/prefs";
import { cellAt, ensoAt, ensoIndex, monthLabelStep, neighbour, yearLabels, ymKey, type CalendarCell, type CalendarGrid as Grid } from "./calendarModel";
import { CalendarTooltip } from "./CalendarTooltip";
import "./Calendar.css";

export type CalendarMode = "count" | "anomaly";

interface Props {
  grid: Grid;
  mode: CalendarMode;
  /** Scale of the payload ("viirs_eq" | "modis_eq"), the one plotted: decides the MODIS drift and early VIIRS-eq notes. */
  scale: string;
  /** ENSO block of the payload; null hides the phase strip. */
  enso: EnsoBlock | null;
  /** Chosen month "YYYY-MM" (already defaulted to the latest with data). */
  selected: string | null;
  onSelect: (ym: string) => void;
  mapPeriod?: MapPeriod;
  onRange?: (start: string, end: string) => void;
}

/** Month name for a "YYYY-MM"; `style` "long" for sentences and tooltips, "narrow" for column heads. */
export function monthName(lang: string, month: number, style: "long" | "narrow" | "short" = "long"): string {
  return new Intl.DateTimeFormat(lang, { month: style, timeZone: "UTC" }).format(new Date(Date.UTC(2001, month - 1, 1)));
}

export function CalendarGrid({ grid, mode, scale, enso, selected, onSelect, mapPeriod, onRange }: Props) {
  const t = useT();
  const { theme, lang } = usePrefs();
  const wrap = useRef<HTMLDivElement>(null);
  const [focusYm, setFocusYm] = useState<string | null>(null);
  const [tip, setTip] = useState<{ ym: string; anchor: HTMLElement } | null>(null);
  /** Distance between two columns / rows of cells, px; decides which labels are shown. */
  const [pitch, setPitch] = useState({ x: Infinity, y: Infinity });
  const nYears = grid.years.length;
  const ensoByYm = useMemo(() => ensoIndex(enso), [enso]);

  // Thin the labels when rows or columns are too small for them (the full name stays in aria-label).
  useEffect(() => {
    const el = wrap.current?.querySelector<HTMLElement>(".cal-grid");
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const first = el.querySelector("[role=gridcell]")?.getBoundingClientRect();
      if (first && first.width > 0) setPitch({ x: first.width + 2, y: first.height + 2 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [nYears]);

  // Narrow screens: the grid scrolls sideways, so bring the chosen month into view. Only the grid's own
  // scrollLeft moves (scrollIntoView would move the page too).
  const scrolled = useRef(false);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el || !selected) return;
    const reveal = (smooth: boolean) => {
      const cell = el.querySelector<HTMLElement>(`[data-ym="${selected}"]`);
      const pinned = el.querySelector<HTMLElement>(".cal-rowhead");
      if (!cell || !pinned || el.scrollWidth <= el.clientWidth) return;
      const view = el.getBoundingClientRect();
      const box = cell.getBoundingClientRect();
      const start = view.left + pinned.getBoundingClientRect().width;
      if (box.left >= start && box.right <= view.right) return;
      const left = el.scrollLeft + box.left + box.width / 2 - (start + view.right) / 2;
      const still = !smooth || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (el.scrollTo) el.scrollTo({ left, behavior: still ? "auto" : "smooth" });
      else el.scrollLeft = left;
    };
    reveal(scrolled.current);
    scrolled.current = true;
    if (typeof ResizeObserver === "undefined") return;
    // A change of width (rotation, resizing the window) reveals it again, without animation.
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== width) reveal(false);
      width = el.clientWidth;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [selected, nYears]);

  // Year labels cut by the sideways scroll are hidden; runs after every render and on scroll or resize.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const mark = () => {
      const view = el.getBoundingClientRect();
      const start = view.left + (el.querySelector(".cal-corner")?.getBoundingClientRect().width ?? 0);
      const scrolls = el.scrollWidth > el.clientWidth;
      for (const text of el.querySelectorAll<HTMLElement>(".cal-coltext")) {
        const box = text.getBoundingClientRect();
        text.dataset.cut = String(scrolls && (box.left < start - 0.5 || box.right > view.right + 0.5));
      }
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(mark);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", mark);
      ro?.disconnect();
    };
  });

  const num = (v: number) => formatNumber(v, lang);
  const label = (c: CalendarCell) => `${monthName(lang, c.month)} ${c.year}`;
  const roving = focusYm && grid.cells.has(focusYm) ? focusYm : selected ?? ymKey(grid.years[0], 1);

  const colorOf = (c: CalendarCell) =>
    mode === "count" ? sequentialColor(c.value, grid.max, theme) : divergingColor(c.ratio, theme);

  const show = (anchor: HTMLElement, ym: string) => setTip({ ym, anchor });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, c: CalendarCell) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (e.key === "Enter" && e.shiftKey && selected && onRange) { onRange(selected, c.ym); return; }
      if (c.value !== null) onSelect(c.ym);
      return;
    }
    const next = neighbour(grid, c.ym, e.key);
    if (!next) return;
    e.preventDefault();
    wrap.current?.querySelector<HTMLElement>(`[data-ym="${next}"]`)?.focus();
  };

  const tipCell = tip ? cellAt(grid, tip.ym) : null;
  const tipStatus = tipCell && tipCell.value !== null ? statusView(tipCell.statusInfo, scale, t) : null;
  const tipRatio = tipCell?.ratio ?? null;
  const monthStep = monthLabelStep(pitch.y);
  const yearOn = yearLabels(nYears, pitch.x);

  return (
    <div className="cal-wrap" ref={wrap} onMouseLeave={() => setTip(null)}>
      <div
        className="cal-grid"
        role="grid"
        aria-label={t.calendar.gridLabel}
        data-testid="calendar-grid"
        data-mode={mode}
        style={{ "--years": nYears } as CSSProperties}
      >
        <div className="cal-row" role="row">
          <span className="cal-corner" role="columnheader" aria-hidden="true" />
          {grid.years.map((year, i) => (
            <span key={year} className="cal-colhead num" role="columnheader" aria-label={String(year)}>
              <span className="cal-coltext" data-labelled={yearOn[i]}>
                {year}
              </span>
            </span>
          ))}
        </div>
        {Array.from({ length: 12 }, (_, mi) => (
          <div className="cal-row" role="row" key={mi}>
            <span className="cal-rowhead" role="rowheader" aria-label={monthName(lang, mi + 1)}>
              <span className="cal-rowtext" data-labelled={mi % monthStep === 0}>
                {monthName(lang, mi + 1, "short")}
              </span>
            </span>
            {grid.years.map((year) => {
              const c = cellAt(grid, ymKey(year, mi + 1));
              const color = colorOf(c);
              const isSel = c.ym === selected;
              const rangeSelected = mapPeriod?.kind === "range" && c.ym >= mapPeriod.start && c.ym <= mapPeriod.end;
              const seasonSelected = mapPeriod?.kind === "season" && mapPeriod.years[0] <= c.year && c.year <= mapPeriod.years[1] && mapPeriod.months.includes(c.month);
              const isPeriodSelected = rangeSelected || seasonSelected;
              const prov = c.value !== null && c.statusInfo.provisional === true;
              const style: CSSProperties | undefined = color ? { backgroundColor: color } : undefined;
              return (
                <div
                  key={c.ym}
                  role="gridcell"
                  className={`cal-cell${color ? "" : " nodata"}${isSel ? " chosen" : ""}${isPeriodSelected ? " period-selected" : ""}${prov ? " provisional" : ""}`}
                  style={style}
                  tabIndex={c.ym === roving ? 0 : -1}
                  aria-selected={isSel || isPeriodSelected}
                  aria-label={
                    c.value === null
                      ? format(t.calendar.cellLabelNone, { month: label(c) })
                      : format(t.calendar.cellLabel, { month: label(c), count: num(c.value) }) +
                        (prov ? `, ${t.status.cellProvisional}` : "")
                  }
                  aria-describedby={tip?.ym === c.ym ? "cal-tip" : undefined}
                  data-ym={c.ym}
                  data-value={c.value ?? ""}
                  data-ratio={c.ratio ?? ""}
                  data-color={color ?? ""}
                  data-status={c.status}
                  data-provisional={prov}
                  onClick={(e) => { if (c.value === null) return; if (e.shiftKey && selected && onRange) onRange(selected, c.ym); else onSelect(c.ym); }}
                  onKeyDown={(e) => onKeyDown(e, c)}
                  onMouseEnter={(e) => show(e.currentTarget, c.ym)}
                  onFocus={(e) => {
                    setFocusYm(c.ym);
                    show(e.currentTarget, c.ym);
                  }}
                  onBlur={() => setTip(null)}
                />
              );
            })}
          </div>
        ))}
      </div>

      {enso && (
        <div
          className="enso-strip"
          role="group"
          aria-label={format(t.calendar.enso.strip, { source: enso.source })}
          data-testid="enso-strip"
          style={{ "--years": nYears } as CSSProperties}
        >
          <span className="enso-title" aria-hidden="true">
            {t.calendar.enso.title}
          </span>
          {grid.years.map((year) => (
            <div className="enso-year" key={year} data-year={year}>
              {Array.from({ length: 12 }, (_, mi) => {
                const ym = ymKey(year, mi + 1);
                const m = ensoAt(ensoByYm, ym);
                const base = { month: label({ year, month: mi + 1 } as CalendarCell), source: enso.source, start: enso.period.start, end: enso.period.end };
                const text =
                  m.oni === null || m.phase === null
                    ? format(t.calendar.enso.segNone, base)
                    : format(t.calendar.enso.seg, { ...base, oni: m.oni.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 2 }), phase: t.calendar.enso[m.phase] });
                return <span key={ym} className="enso-seg" role="img" aria-label={text} title={text} data-enso-ym={ym} data-phase={m.phase ?? "none"} />;
              })}
            </div>
          ))}
        </div>
      )}

      {tip && tipCell && (
        <CalendarTooltip anchor={tip.anchor}>
          <strong>{label(tipCell)}</strong>
          {tipCell.value === null ? (
            <span>{t.calendar.noData}</span>
          ) : (
            <>
              <span>
                {t.calendar.count}: <span className="num" data-testid="tip-count">{num(tipCell.value)}</span>
                {tipCell.status === "estimated" && <em data-testid="tip-estimated"> ({t.calendar.estimated})</em>}
              </span>
              {mode === "anomaly" && (
                <span>
                  {t.calendar.vsMedian}:{" "}
                  {tipRatio === null || tipCell.median === null ? (
                    t.calendar.noData
                  ) : (
                    <span className="num" data-testid="tip-anomaly">
                      {`${tipRatio > 0 ? "+" : ""}${(tipRatio * 100).toLocaleString(lang, { maximumFractionDigits: 0 })} % (${t.calendar.median}: ${num(tipCell.median)})`}
                    </span>
                  )}
                </span>
              )}
            </>
          )}
          {tipStatus?.provisional && (
            <span data-testid="tip-provisional">
              {t.status.provisionalTip}
              {tipStatus.sourceText && (
                <>
                  {" · "}
                  {t.status.sourceLevel}: <span data-testid="tip-source-level">{tipStatus.sourceText}</span>
                </>
              )}
            </span>
          )}
          {tipStatus?.drift && <span data-testid="tip-drift">{t.status.drift}</span>}
          {tipCell.value !== null && earlyViirsEq(scale, tipCell.status, tipCell.year, tipCell.month) && (
            <span data-testid="tip-early-viirs">{t.status.earlyViirs}</span>
          )}
        </CalendarTooltip>
      )}
    </div>
  );
}
