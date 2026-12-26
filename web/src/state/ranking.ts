// Province ranking (SA8.6): values, own median, ratio and sorting. Pure.
import type { ApiScale, CalendarPayload } from "../api/types";
import { compareMonths, compareYears, perArea } from "./compare";

export interface RankValue {
  value: number | null;
  median: number | null;
  /** value / median; null without both, with a median of 0, or for a partial year. */
  ratio: number | null;
  estimated: boolean;
  provisional: boolean;
  /** Months summed (1 in month mode). */
  nMonths: number;
  partialYear: boolean;
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = (s.length - 1) / 2;
  return (s[Math.floor(mid)] + s[Math.ceil(mid)]) / 2;
}

export const ratioOf = (value: number | null, med: number | null): number | null =>
  value === null || med === null || !(med > 0) ? null : value / med;

/**
 * The app's median (backend climatology.py): years with all 12 months on this scale, never the reference year itself
 * (2001-2025 for a reference in 2026; one year fewer for a reference inside that span).
 */
export function baselineYears(cal: CalendarPayload, scale: ApiScale, refYear: number): number[] {
  return compareYears(cal, scale)
    .filter((y) => y.complete && y.year !== refYear)
    .map((y) => y.year);
}

export function monthValue(cal: CalendarPayload, scale: ApiScale, ym: string): RankValue {
  const months = compareMonths(cal, scale);
  const [year, month] = ym.split("-").map(Number);
  const row = months.find((m) => m.key === ym);
  const base = new Set(baselineYears(cal, scale, year));
  const med = median(months.filter((m) => m.month === month && base.has(m.year) && m.count !== null).map((m) => m.count!));
  const value = row?.count ?? null;
  return {
    value,
    median: med,
    ratio: ratioOf(value, med),
    estimated: value !== null && row?.status === "estimated",
    provisional: value !== null && row?.provisional === true,
    nMonths: value === null ? 0 : 1,
    partialYear: false,
  };
}

export function yearValue(cal: CalendarPayload, scale: ApiScale, year: number): RankValue {
  const years = compareYears(cal, scale);
  const row = years.find((y) => y.year === year);
  const base = new Set(baselineYears(cal, scale, year));
  const med = median(years.filter((y) => base.has(y.year) && y.count !== null).map((y) => y.count!));
  const value = row && row.nMonths > 0 ? row.count : null;
  const partialYear = !row?.complete;
  return {
    value,
    median: med,
    ratio: partialYear ? null : ratioOf(value, med),
    estimated: value !== null && (row?.estimatedMonths ?? 0) > 0,
    provisional: value !== null && (row?.provisionalMonths ?? 0) > 0,
    nMonths: row?.nMonths ?? 0,
    partialYear,
  };
}

export interface RankRow {
  id: string;
  name: string;
  areaKm2: number;
  data: RankValue | null;
}

export type SortKey = "name" | "value" | "density" | "ratio";
export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}

export const DEFAULT_SORT: Sort = { key: "density", dir: "desc" };

export const densityOf = (row: RankRow): number | null => perArea(row.data?.value ?? null, row.areaKm2);

const numberOf = (row: RankRow, key: Exclude<SortKey, "name">): number | null =>
  key === "density" ? densityOf(row) : (row.data?.[key] ?? null);

const byName = new Intl.Collator("es", { sensitivity: "base" });

/** Missing values are last in both directions; ties by name. */
export function sortRows(rows: readonly RankRow[], { key, dir }: Sort): RankRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === "name") return sign * byName.compare(a.name, b.name);
    const x = numberOf(a, key);
    const y = numberOf(b, key);
    if (x === null || y === null) return x === y ? byName.compare(a.name, b.name) : x === null ? 1 : -1;
    return x === y ? byName.compare(a.name, b.name) : sign * (x - y);
  });
}

/** Clicking the sorted column flips it; a new column starts A-Z for names and highest first for numbers. */
export const nextSort = (sort: Sort, key: SortKey): Sort =>
  sort.key === key ? { key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" };
