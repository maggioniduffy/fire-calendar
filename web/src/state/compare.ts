// Compare areas (SA8.6): URL parameters and series. Pure; no React, no DOM.
import type { RegionInfo } from "../api/staticClient";
import type { ApiScale, CalendarPayload, EqStatus } from "../api/types";

export const MAX_EXTRA = 2;
export type Unit = "count" | "km2";

export interface CompareParams {
  /** Areas added to the current one, at most MAX_EXTRA, known ids only. */
  ids: string[];
  unit: Unit;
  /** Current area the link was made with; only read next to `ids`. */
  area: string | null;
}

export function parseCompare(search: string, areas: readonly RegionInfo[]): CompareParams {
  const params = new URLSearchParams(search);
  const known = new Set(areas.map((a) => a.id));
  const area = params.get("area");
  const base = area && known.has(area) ? area : null;
  const ids = [...new Set((params.get("compare") ?? "").split(","))].filter((id) => known.has(id) && id !== base).slice(0, MAX_EXTRA);
  return { ids, unit: params.get("unit") === "km2" ? "km2" : "count", area: ids.length ? base : null };
}

/** Same query with the comparison written into it; every other parameter is kept. */
export function compareSearch(search: string, { ids, unit, area }: CompareParams): string {
  const params = new URLSearchParams(search);
  for (const key of ["compare", "unit", "area"]) params.delete(key);
  if (ids.length) {
    params.set("compare", ids.join(","));
    if (area) params.set("area", area);
  }
  if (unit === "km2") params.set("unit", unit);
  // Commas are legal in a query and keep the link readable.
  const out = params.toString().replaceAll("%2C", ",");
  return out ? `?${out}` : "";
}

/** Hot spots per 1,000 km2; null without a value or a size. */
export function perArea(value: number | null, areaKm2: number): number | null {
  return value === null || !(areaKm2 > 0) ? null : (value * 1000) / areaKm2;
}

export const inUnit = (value: number | null, unit: Unit, areaKm2: number): number | null =>
  unit === "km2" ? perArea(value, areaKm2) : value;

export interface CompareMonth {
  key: string;
  year: number;
  month: number;
  index: number;
  count: number | null;
  status: EqStatus;
  provisional: boolean;
}

export interface CompareYear {
  year: number;
  count: number | null;
  nMonths: number;
  /** False for partial years: their sum is not an annual total. */
  complete: boolean;
  estimatedMonths: number;
  provisionalMonths: number;
}

export function compareMonths(cal: CalendarPayload, scale: ApiScale): CompareMonth[] {
  return cal.months
    .map((m) => ({
      key: `${m.year}-${String(m.month).padStart(2, "0")}`,
      year: m.year,
      month: m.month,
      index: m.year * 12 + m.month - 1,
      count: m[scale],
      status: m[`${scale}_status`],
      provisional: m.provisional === true,
    }))
    .sort((a, b) => a.index - b.index);
}

export function compareYears(cal: CalendarPayload, scale: ApiScale): CompareYear[] {
  return cal.years
    .map((y) => ({
      year: y.year,
      count: y[scale],
      nMonths: y[`${scale}_n_months`],
      complete: y[`${scale}_complete`] && y[`${scale}_n_months`] === 12,
      estimatedMonths: y[`${scale}_estimated_months`],
      provisionalMonths: y.provisional_months ?? 0,
    }))
    .sort((a, b) => a.year - b.year);
}

/** Lower-case without accents: "Río" matches "rio". */
export const fold = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

export interface AreaOption {
  id: string;
  /** "Río Cuarto (Córdoba)" for a department. */
  label: string;
}

export function areaOptions(areas: readonly RegionInfo[]): AreaOption[] {
  const names = new Map(areas.filter((a) => a.kind === "province").map((a) => [a.id, a.name]));
  return areas.map((a) => ({
    id: a.id,
    label: a.kind === "province" ? a.name : `${a.name} (${names.get(a.province_id ?? "") ?? a.province_id})`,
  }));
}

/** Every typed word somewhere in the label; names starting with the query first, then provinces, then A-Z. */
export function searchAreas(options: readonly AreaOption[], query: string, limit = 8): AreaOption[] {
  const q = fold(query);
  if (!q) return [];
  const words = q.split(/\s+/);
  const rank = (o: AreaOption) => (fold(o.label).startsWith(q) ? 0 : 2) + (o.id.startsWith("p-") ? 0 : 1);
  return options
    .filter((o) => words.every((w) => fold(o.label).includes(w)))
    .sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, "es"))
    .slice(0, limit);
}
