import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import es from "../i18n/es";
import { apiScale, initialSelection, type UiScale } from "../state/selection";
import { CalendarStrip } from "./CalendarStrip";
import { Dashboard } from "./dashboard/Dashboard";
import { Inspector } from "./Inspector";

const selection = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../state/SelectionContext", () => ({ useSelection: () => selection.current }));

const meta = { source: "S", period: "2001-09-01/2003-09-30", notes: { es: [], en: [] }, estimated_note_es: "", estimated_note_en: "", calibration_version: "v" };

/** Payloads with one month (September) of the given year. */
function use(year: number, scale: UiScale = "viirs_eq") {
  const month = {
    year, month: 9, modis_reported: 867, viirs_reported: null, modis_eq: 867, viirs_eq: 8391, cells: 1,
    modis_eq_status: "observed", viirs_eq_status: year < 2012 ? "estimated" : "observed",
  };
  const calendar = {
    meta, n_cells: 1, scale: apiScale(scale), period: { start: `${year}-09`, end: `${year}-09` }, months: [month],
    years: [{ year, modis_eq: 867, modis_eq_n_months: 1, modis_eq_complete: false, modis_eq_estimated_months: 0, viirs_eq: 8391, viirs_eq_n_months: 1, viirs_eq_complete: false, viirs_eq_estimated_months: 1 }],
    band: { month: [], year: [], verified: true, note_es: "", note_en: "" }, enso: null,
  };
  const stats = {
    meta, climatology: { months: [], baseline_years: [2001, 2003], quantile_method: "q" },
    anomaly: { ref: { year, month: 9 }, value: 8391, median: null, percentile: null, pct_anomaly: null },
    key_figures: { total: 8391, most_active_month: null, includes_estimated: false, estimated_months: 0 },
  };
  selection.current = {
    state: { ...initialSelection, scale }, dispatch: () => {},
    data: { status: "ready", calendar, stats, statsPending: false },
  };
}

describe("early VIIRS-eq caveat", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const render = (el: ReactElement) => act(() => root.render(el));
  const byId = (id: string) => host.querySelector(`[data-testid="${id}"]`);

  it("shows in the calendar legend and tooltip, the inspector and under both dashboard charts", () => {
    use(2001);
    render(createElement(CalendarStrip));
    expect(byId("legend-early-viirs")?.textContent).toBe(es.status.legendEarlyViirs);
    act(() => host.querySelector<HTMLElement>('[data-ym="2001-09"]')!.focus());
    expect(byId("tip-early-viirs")?.textContent).toBe(es.status.earlyViirs);

    render(createElement(Inspector));
    expect(byId("early-viirs-note")?.textContent).toBe(es.status.earlyViirs);

    render(createElement(Dashboard));
    expect(byId("chart-monthly")?.textContent).toContain(es.status.legendEarlyViirs);
    expect(byId("chart-yearly")?.textContent).toContain(es.status.legendEarlyViirs);
  });

  it("the reported view keeps the note where VIIRS-eq is plotted, not in the inspector (reported counts)", () => {
    use(2001, "reported");
    render(createElement(CalendarStrip));
    expect(byId("legend-early-viirs")?.textContent).toBe(es.status.legendEarlyViirs);
    act(() => host.querySelector<HTMLElement>('[data-ym="2001-09"]')!.focus());
    expect(byId("tip-early-viirs")?.textContent).toBe(es.status.earlyViirs);

    render(createElement(Dashboard));
    expect(byId("chart-monthly")?.textContent).toContain(es.status.legendEarlyViirs);
    expect(byId("chart-yearly")?.textContent).toContain(es.status.legendEarlyViirs);

    render(createElement(Inspector));
    expect(byId("early-viirs-note")).toBeNull();
  });

  it.each([
    ["a later month", 2003, "viirs_eq"],
    ["the MODIS-eq series", 2001, "modis_eq"],
  ] as const)("is absent for %s", (_, year, scale) => {
    use(year, scale);
    for (const component of [CalendarStrip, Inspector, Dashboard]) {
      render(createElement(component));
      expect(host.textContent).not.toContain(es.status.legendEarlyViirs);
      expect(host.textContent).not.toContain(es.status.earlyViirs);
    }
  });
});
