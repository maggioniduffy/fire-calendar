import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { burnedFixture } from "../../e2e/burned-fixture";
import type { BurnedData, BurnedPayload } from "../api/burned";
import es from "../i18n/es";
import { initialSelection } from "../state/selection";
import { BurnedRow } from "./BurnedRow";
import { BurnedChart } from "./dashboard/BurnedChart";
import { LinkContext } from "./dashboard/link";

const mocked = vi.hoisted(() => ({ data: null as unknown, month: null as string | null }));
vi.mock("../api/burned", () => ({ useBurned: () => mocked.data }));
vi.mock("../state/SelectionContext", () => ({
  useSelection: () => ({ state: { ...initialSelection, month: mocked.month }, dispatch: () => {} }),
}));

const ready = (options = {}): BurnedData => ({ status: "ready", payload: burnedFixture(options) as BurnedPayload });
const cal = { months: ["2016-09", "2016-10", "2016-11"].map((m) => ({ year: 2016, month: Number(m.slice(5)) })) };

describe("burned area views", () => {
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
  const text = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent;
  const row = (data: BurnedData, month: string | null = "2016-09") => {
    mocked.data = data;
    mocked.month = month;
    render(createElement(BurnedRow));
  };

  it("shows the month, its median, the period and the caveat", () => {
    row(ready({ km2: { "2016-09": 1234.5 } }));
    expect(text("fig-burned")).toBe("1.235 km²");
    expect(text("fig-burned-median")).toBe("· mediana 900 km²");
    expect(text("burned-source")).toContain("2005-01 a 2016-12");
    expect(text("burned-caveat")).toBe(es.burned.caveat);
    expect(text("burned-status")).toBeUndefined();
  });

  it("shows a zero as a value", () => {
    row(ready({ km2: { "2016-09": 0 } }));
    expect(text("fig-burned")).toBe("0 km²");
  });

  it.each([
    ["partial", ready({ unmapped: { "2016-09": 0.23 } }), "2016-09", "Parcial: 23"],
    ["no value", ready({ unmapped: { "2016-09": 0.8 } }), "2016-09", "Sin valor: 80"],
    ["not yet", ready({ end: "2016-10" }), "2016-11", "llega hasta 2016-10"],
    ["not published", { status: "unpublished" } as BurnedData, "2016-09", es.burned.unpublished],
    ["error", { status: "error" } as BurnedData, "2016-09", es.burned.error],
    ["loading", { status: "loading" } as BurnedData, "2016-09", es.burned.loading],
    ["no land", ready({ landKm2: 0 }), "2016-09", es.burned.noLand],
  ])("says when the value is %s", (_, data, month, expected) => {
    row(data, month);
    expect(text("burned-status")).toContain(expected);
  });

  const chart = (data: BurnedData) => {
    mocked.data = data;
    const link = { hover: null, setHover: () => {}, selected: null, select: () => {} };
    render(createElement(LinkContext.Provider, { value: link }, createElement(BurnedChart, { cal: cal as never })));
  };

  it("draws one bar per month with a value and marks the others under the axis", () => {
    chart(ready({ end: "2016-10", unmapped: { "2016-09": 0.8, "2016-10": 0.2 }, km2: { "2016-10": 0 } }));
    const months = (cls: string) => [...host.querySelectorAll(`[data-testid="burned-svg"] .${cls}`)].map((e) => e.getAttribute("data-month"));
    expect(months("d-bar")).toEqual(["2016-10"]);
    expect(months("d-bar-partial")).toEqual(["2016-10"]);
    expect(months("d-burned-gap")).toEqual(["2016-09", "2016-11"]);
    expect(text("burned-note")).toContain("no es una evidencia independiente");
  });

  it.each(["loading", "error", "unpublished"] as const)("says when it is %s instead of drawing", (status) => {
    chart({ status });
    expect(host.querySelector("svg")).toBeNull();
    expect(text("burned-chart-status")).toBe(es.burned[status]);
  });
});
