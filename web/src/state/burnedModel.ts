// Pure helpers of the burned-area views (SA8.7).
import type { BurnedFlag, BurnedPayload } from "../api/burned";
import { formatNumber } from "../i18n";

const index = (ym: string): number => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;

export interface BurnedMonth {
  km2: number | null;
  unmapped: number | null;
  /** "not_yet": later than the last month of the source; "no_data": no value for another reason. */
  state: "ok" | "partial" | "no_value" | "no_data" | "not_yet";
}

export function burnedMonth(p: BurnedPayload, ym: string): BurnedMonth {
  if (ym > p.period.end) return { km2: null, unmapped: null, state: "not_yet" };
  const i = index(ym) - index(p.period.start);
  if (i < 0 || i >= p.km2.length) return { km2: null, unmapped: null, state: "no_data" };
  const flag: BurnedFlag = p.flags[i];
  return { km2: p.km2[i], unmapped: p.unmapped[i], state: flag ?? "ok" };
}

export const medianOf = (p: BurnedPayload, ym: string): number | null => p.median[Number(ym.slice(5, 7)) - 1] ?? null;

/** One decimal under 10 km² (a pixel is 0.2 km²), none above; 0 is a real zero. */
export function formatKm2(value: number | null, lang: string): string {
  return value === null ? "—" : formatNumber(value, lang, value < 10 ? 1 : 0);
}

/** 0.1234 -> "12 %" / "12%". Shares just over a threshold are not rounded down onto it. */
export function formatShare(share: number, lang: string): string {
  const digits = Math.round(share * 100) === 10 || Math.round(share * 100) === 50 ? 1 : 0;
  return new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: digits }).format(share);
}
