import { describe, expect, it } from "vitest";
import en from "../i18n/en";
import es from "../i18n/es";
import { periodLabel } from "./periodLabel";

describe("periodLabel", () => {
  it("uses the singular for a one-month range or season", () => {
    const range = { kind: "range", start: "2020-09", end: "2020-09" } as const;
    expect(periodLabel(es, range, null, "es")).toBe("2020-09 – 2020-09 · 1 mes");
    expect(periodLabel(en, range, null, "en")).toBe("2020-09 – 2020-09 · 1 month");
    const season = { kind: "season", months: [9], years: [2020, 2020] as [number, number] } as const;
    expect(periodLabel(es, { ...season, months: [9] }, null, "es")).toMatch(/· 1 mes$/);
    expect(periodLabel(en, { ...season, months: [9] }, null, "en")).toMatch(/· 1 month$/);
  });

  it("keeps the plural and the month names otherwise", () => {
    expect(periodLabel(es, { kind: "range", start: "2019-12", end: "2020-01" }, null, "es")).toBe("2019-12 – 2020-01 · 2 meses");
    expect(periodLabel(en, { kind: "season", months: [8, 9], years: [2019, 2020] }, null, "en")).toBe("Aug–Sep · 2019–2020 · 4 months");
    expect(periodLabel(es, { kind: "month" }, "2020-09", "es")).toBe("2020-09");
  });
});
