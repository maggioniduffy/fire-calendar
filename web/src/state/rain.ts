// Rainfall (SA8.5): pure helpers over the `/rain` payload. No React, no DOM.
import type { RainPayload } from "../api/types";

export type SpiClass = "muchLess" | "less" | "near" | "more" | "muchMore";

/** From this absolute value on, 30 reference years cannot size how rare it is. */
export const SPI_RARE = 2.5;
/** The API clips SPI to +-3. */
export const SPI_CLIP = 3;

/** Classes of docs/design.md: <= -1.5, (-1.5, -1], (-1, 1), [1, 1.5), >= 1.5. */
export function spiClass(value: number): SpiClass {
  if (value <= -1.5) return "muchLess";
  if (value <= -1) return "less";
  if (value < 1) return "near";
  if (value < 1.5) return "more";
  return "muchMore";
}

/** Months since year 0 of "YYYY-MM". */
const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;

export interface RainMonth {
  mm: number | null;
  spi3: number | null;
  /** SPI-3 is unstable for this calendar month (arid). */
  arid: boolean;
  /** This calendar month never has an SPI-3 (almost no rain in the reference). */
  noSpi: boolean;
  /** The month is later than the last month of rainfall. */
  afterEnd: boolean;
}

/** The rainfall of one month of the fire period; a month outside the rainfall series has no values. */
export function rainAt(rain: RainPayload, year: number, month: number): RainMonth {
  const i = year * 12 + month - 1 - monthIndex(rain.period.start);
  return {
    mm: rain.mm[i] ?? null,
    spi3: rain.spi3.values[i] ?? null,
    arid: rain.spi3.arid[month - 1] ?? false,
    noSpi: (rain.spi3.no_spi[month - 1] ?? null) !== null,
    afterEnd: year * 12 + month - 1 > monthIndex(rain.period.end),
  };
}

/** "−1.72" / "+0.40"; the clipped ends read "≤ −3" and "≥ +3". */
export function formatSpi(value: number, lang: string): string {
  const clipped = Math.abs(value) >= SPI_CLIP;
  const text = new Intl.NumberFormat(lang, {
    minimumFractionDigits: clipped ? 0 : 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
  })
    .format(value)
    .replace("-", "−");
  if (!clipped) return text;
  return `${value < 0 ? "≤" : "≥"} ${text}`;
}
