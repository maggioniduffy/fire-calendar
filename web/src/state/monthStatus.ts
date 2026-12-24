import type { Messages } from "../i18n";
import type { MonthRow, MonthStatus } from "../api/types";

/** Flags of a month that the UI marks; `drift` already accounts for the scale it is shown in. */
export interface StatusView {
  provisional: boolean;
  /** Source level(s) in plain words, "" when the payload carries none. */
  sourceText: string;
  drift: boolean;
}

/** Scales in which MODIS counts are part of the figure: only there the orbit-drift note applies. */
export const modisScale = (scale: string): boolean => scale === "modis_eq" || scale === "reported";

/** "api-sp+nrt" -> "procesamiento estándar (API de FIRMS) + tiempo casi real (NRT)". Unknown codes are kept as they are. */
export function sourceLevelText(status: MonthStatus, t: Messages): string {
  const levels = t.status.levels as Record<string, string>;
  const raw = status.source_levels || status.source_level || "";
  return raw
    .split("+")
    .filter(Boolean)
    .map((l) => levels[l] ?? l)
    .join(" + ");
}

export function statusView(status: MonthStatus | null | undefined, scale: string, t: Messages): StatusView {
  if (!status) return { provisional: false, sourceText: "", drift: false };
  return {
    provisional: status.provisional === true,
    sourceText: sourceLevelText(status, t),
    drift: status.modis_drift === true && modisScale(scale),
  };
}

/**
 * An estimated VIIRS-eq month before 2002-08 uses the Terra-only factor (Aqua absent or incomplete): an unverified
 * extrapolation. `scale` is the scale of the figure shown: the payload's where it is plotted (the calendar and
 * dashboard plot VIIRS-eq in the "reported" view too), the UI series in the inspector, which then shows reported counts.
 */
export function earlyViirsEq(scale: string, status: string, year: number, month: number): boolean {
  return scale === "viirs_eq" && status === "estimated" && (year < 2002 || (year === 2002 && month < 8));
}

/** Some month with a VIIRS-eq value in `months` is such an extrapolation. */
export function hasEarlyViirsEq(scale: string, months: MonthRow[]): boolean {
  return months.some((m) => m.viirs_eq !== null && earlyViirsEq(scale, m.viirs_eq_status, m.year, m.month));
}
