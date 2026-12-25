import { describe, expect, it } from "vitest";
import type { RegionInfo } from "../api/staticClient";
import { areaOptions, compareSearch, compareYears, inUnit, parseCompare, perArea, searchAreas } from "./compare";
import type { CalendarPayload } from "../api/types";

const area = (id: string, name: string, province_id: string | null = null): RegionInfo => ({
  id, name, province_id, kind: province_id ? "department" : "province", bbox: [0, 1, 0, 1], area_km2: 1000, n_cells: 1,
});
const areas = [area("p-cordoba", "Córdoba"), area("p-san-luis", "San Luis"), area("p-entre-rios", "Entre Ríos"), area("d-rc", "Río Cuarto", "p-cordoba")];

describe("comparison in the URL", () => {
  it("reads ids, unit and the area of the link", () => {
    expect(parseCompare("?compare=p-san-luis,d-rc&unit=km2&area=p-cordoba", areas)).toEqual({ ids: ["p-san-luis", "d-rc"], unit: "km2", area: "p-cordoba" });
  });
  it("ignores unknown, repeated and surplus ids, the linked area itself and a bad unit", () => {
    expect(parseCompare("?compare=nope,p-san-luis,p-san-luis,p-cordoba,d-rc,p-entre-rios&unit=acres&area=p-cordoba", areas)).toEqual({ ids: ["p-san-luis", "d-rc"], unit: "count", area: "p-cordoba" });
    expect(parseCompare("?compare=zz&area=p-cordoba", areas)).toEqual({ ids: [], unit: "count", area: null });
  });
  it("leaves old URLs as they are and keeps other parameters", () => {
    const old = "?month=2020-08&range=2020-01..2020-03";
    expect(parseCompare(old, areas)).toEqual({ ids: [], unit: "count", area: null });
    const written = compareSearch("?month=2020-08", { ids: ["p-san-luis", "d-rc"], unit: "km2", area: "p-cordoba" });
    expect(written).toBe("?month=2020-08&compare=p-san-luis,d-rc&area=p-cordoba&unit=km2");
    expect(compareSearch(written, { ids: [], unit: "count", area: "p-cordoba" })).toBe("?month=2020-08");
    expect(compareSearch("", { ids: [], unit: "count", area: null })).toBe("");
  });
});

describe("area search", () => {
  const options = areaOptions(areas);
  it("ignores accents and case", () => {
    expect(searchAreas(options, "rio cuar").map((o) => o.label)).toEqual(["Río Cuarto (Córdoba)"]);
    expect(searchAreas(options, "CORDOBA").map((o) => o.id)).toEqual(["p-cordoba", "d-rc"]);
    expect(searchAreas(options, "  ")).toEqual([]);
  });
});

describe("values", () => {
  it("per 1,000 km2; null stays null and a size of 0 gives none", () => {
    expect(perArea(50, 25000)).toBe(2);
    expect(perArea(null, 25000)).toBeNull();
    expect(perArea(5, 0)).toBeNull();
    expect(inUnit(50, "count", 25000)).toBe(50);
  });
  it("a year short of 12 months is not complete", () => {
    const row = (year: number, n: number) => ({ year, viirs_eq: 10, viirs_eq_n_months: n, viirs_eq_complete: n === 12, viirs_eq_estimated_months: 0, provisional_months: 0 });
    const years = compareYears({ years: [row(2001, 12), row(2000, 2)] } as unknown as CalendarPayload, "viirs_eq");
    expect(years.map((y) => [y.year, y.complete])).toEqual([[2000, false], [2001, true]]);
  });
});
