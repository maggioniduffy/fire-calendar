import { describe, expect, it } from "vitest";
import type { CalendarPayload } from "../api/types";
import { baselineYears, median, monthValue, nextSort, ratioOf, sortRows, yearValue, type RankRow, type RankValue } from "./ranking";

/** 2000 (Nov-Dec), 2001-2003 complete, 2004 (Jan-Jun). Every month of year y holds `values[y]`. */
function cal(values: Record<number, number> = { 2000: 1, 2001: 2, 2002: 4, 2003: 9, 2004: 100 }): CalendarPayload {
  const span: Record<number, number[]> = { 2000: [11, 12], 2004: [1, 2, 3, 4, 5, 6] };
  const all = Array.from({ length: 12 }, (_, i) => i + 1);
  const months = Object.keys(values).map(Number).flatMap((year) =>
    (span[year] ?? all).map((month) => ({
      year, month, viirs_eq: values[year], viirs_eq_status: year === 2001 ? "estimated" : "observed", provisional: year === 2004,
    })),
  );
  const years = Object.keys(values).map(Number).map((year) => {
    const n = (span[year] ?? all).length;
    return { year, viirs_eq: values[year] * n, viirs_eq_n_months: n, viirs_eq_complete: n === 12, viirs_eq_estimated_months: year === 2001 ? n : 0, provisional_months: year === 2004 ? n : 0 };
  });
  return { months, years } as unknown as CalendarPayload;
}

describe("own median", () => {
  it("median of odd, even and empty lists", () => {
    expect(median([9, 2, 4])).toBe(4);
    expect(median([4, 2])).toBe(3);
    expect(median([])).toBeNull();
  });
  it("uses complete years without the reference year, as the backend does", () => {
    expect(baselineYears(cal(), "viirs_eq", 2004)).toEqual([2001, 2002, 2003]);
    expect(baselineYears(cal(), "viirs_eq", 2002)).toEqual([2001, 2003]);
  });
  it("month: value, median of that calendar month and ratio", () => {
    expect(monthValue(cal(), "viirs_eq", "2004-03")).toMatchObject({ value: 100, median: 4, ratio: 25, provisional: true, estimated: false });
    expect(monthValue(cal(), "viirs_eq", "2002-03")).toMatchObject({ value: 4, median: 5.5 });
    expect(monthValue(cal(), "viirs_eq", "2001-03").estimated).toBe(true);
    // A month outside the series has no value and no ratio.
    expect(monthValue(cal(), "viirs_eq", "2004-09")).toMatchObject({ value: null, ratio: null });
  });
  it("year: full totals; a partial year is summed but never compared", () => {
    expect(yearValue(cal(), "viirs_eq", 2003)).toMatchObject({ value: 108, median: 36, ratio: 3, partialYear: false, nMonths: 12 });
    expect(yearValue(cal(), "viirs_eq", 2004)).toMatchObject({ value: 600, median: 48, ratio: null, partialYear: true, nMonths: 6 });
  });
  it("a median of 0 or a missing value gives no ratio, never Infinity", () => {
    expect(ratioOf(5, 0)).toBeNull();
    expect(ratioOf(0, 0)).toBeNull();
    expect(ratioOf(null, 3)).toBeNull();
    expect(monthValue(cal({ 2001: 0, 2002: 0, 2003: 0, 2004: 7 }), "viirs_eq", "2004-01").ratio).toBeNull();
  });
});

describe("sorting", () => {
  const row = (name: string, value: number | null, ratio: number | null = value, areaKm2 = 1000): RankRow => ({
    id: name, name, areaKm2, data: { value, ratio } as RankValue,
  });
  const rows = [row("Salta", 5), row("Chaco", null), row("Ñandú", 5), row("Álamo", 20), row("Formosa", 1, null), { id: "Jujuy", name: "Jujuy", areaKm2: 1000, data: null }];
  const names = (key: "name" | "value" | "density" | "ratio", dir: "asc" | "desc") => sortRows(rows, { key, dir }).map((r) => r.name);

  it("puts missing values last both ways and breaks ties by name", () => {
    expect(names("density", "desc")).toEqual(["Álamo", "Ñandú", "Salta", "Formosa", "Chaco", "Jujuy"]);
    expect(names("value", "asc")).toEqual(["Formosa", "Ñandú", "Salta", "Álamo", "Chaco", "Jujuy"]);
    expect(names("ratio", "desc")).toEqual(["Álamo", "Ñandú", "Salta", "Chaco", "Formosa", "Jujuy"]);
  });
  it("sorts names by Spanish collation", () => {
    expect(names("name", "asc")).toEqual(["Álamo", "Chaco", "Formosa", "Jujuy", "Ñandú", "Salta"]);
  });
  it("flips the sorted column and starts a new one where it reads", () => {
    expect(nextSort({ key: "density", dir: "desc" }, "density")).toEqual({ key: "density", dir: "asc" });
    expect(nextSort({ key: "density", dir: "desc" }, "name")).toEqual({ key: "name", dir: "asc" });
    expect(nextSort({ key: "name", dir: "asc" }, "ratio")).toEqual({ key: "ratio", dir: "desc" });
  });
});
