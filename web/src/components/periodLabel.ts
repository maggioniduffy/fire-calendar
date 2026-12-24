import { format, formatNumber, type Messages } from "../i18n";
import type { MapPeriod } from "../state/selection";

/** Label of the map card: the chosen month, or the range / season with its number of months. */
export function periodLabel(t: Messages, period: MapPeriod, month: string | null, lang: string): string {
  if (period.kind === "month") return month ?? "—";
  if (period.kind === "range") {
    const { start, end } = period;
    const n = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5)) - Number(start.slice(5)) + 1;
    return format(n === 1 ? t.map.rangeLabelOne : t.map.rangeLabel, { start, end, n: formatNumber(n, lang) });
  }
  const short = new Intl.DateTimeFormat(lang, { month: "short", timeZone: "UTC" });
  const names = period.months.map((m) => short.format(new Date(Date.UTC(2001, m - 1, 1))));
  const consecutive = period.months.every((m, i, all) => i === 0 || m === all[i - 1] + 1);
  const months = names.length > 1 && consecutive ? `${names[0]}–${names.at(-1)}` : names.join("–");
  const n = period.months.length * (period.years[1] - period.years[0] + 1);
  return format(n === 1 ? t.map.seasonLabelOne : t.map.seasonLabel, {
    months,
    years: `${period.years[0]}–${period.years[1]}`,
    n: formatNumber(n, lang),
  });
}
