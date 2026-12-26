// Hot-spot CSV of the published version (SA8.8): pure geometry and CSV text; the tiles are fetched by staticClient.

/** Largest map period one CSV can cover: each month is up to a few MB of tiles. */
export const MAX_CSV_MONTHS = 36;

/** `[lat, lon, acq_date, acq_time, sensor, frp, daynight, confidence]` (SA7.2 contract); confidence is a class or a %. */
export type DetectionRow = [number, number, string, string, string, number | null, string | null, string | number | null];

/** Even-odd ray casting over one ring of [lon, lat]; the ring may be open or closed. */
function inRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[j];
    const [x2, y2] = ring[i];
    if (y1 > lat !== y2 > lat && lon < x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1)) inside = !inside;
  }
  return inside;
}

/** Inside any exterior ring (the outline has one per part of a multipolygon; holes are not published). */
export const inOutline = (lon: number, lat: number, outline: number[][][]): boolean =>
  outline.some((ring) => inRing(lon, lat, ring));

export interface HotspotMonth {
  month: string;
  /** Source levels of the month, "" when the calendar has none. */
  level: string;
  provisional: boolean | null;
}

export interface HotspotPoint {
  row: DetectionRow;
  month: string;
  /** The 0.1 degree cell of the point belongs to the area, which is how the series counts. */
  inSeriesCells: boolean;
}

export interface Hotspots {
  points: HotspotPoint[];
  months: HotspotMonth[];
  /** Selected months with no published raw detections. */
  missing: string[];
}

export const CSV_COLUMNS = [
  "record_type", "acq_datetime", "acq_date", "sensor", "daynight", "latitude", "longitude", "confidence_pct",
  "confidence_class", "frp", "in_series_cells", "processing_level", "provisional", "period", "source",
] as const; // prettier-ignore

/** A CSV field. Text that a spreadsheet would read as a formula gets a leading quote; numbers are left alone. */
export function csvField(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The file: one row per detection, then one `month_without_raw_detections` row per month that has none published,
 * so a gap is never silent.
 */
export function hotspotsCsv(data: Hotspots, source: string, period: string): string {
  const info = new Map(data.months.map((m) => [m.month, m]));
  const line = (values: Partial<Record<(typeof CSV_COLUMNS)[number], string | number | boolean | null>>) =>
    CSV_COLUMNS.map((c) => csvField(values[c])).join(",");
  const status = (month: string) => ({
    processing_level: info.get(month)?.level ?? "",
    provisional: info.get(month)?.provisional ?? null,
    period,
    source,
  });
  const rows = data.points.map(({ row: [lat, lon, date, time, sensor, frp, daynight, confidence], month, inSeriesCells }) =>
    line({
      record_type: "detection",
      acq_datetime: /^\d{4}$/.test(time) ? `${date} ${time.slice(0, 2)}:${time.slice(2)}:00` : "",
      acq_date: date,
      sensor,
      daynight,
      latitude: lat,
      longitude: lon,
      confidence_pct: typeof confidence === "number" ? confidence : null,
      confidence_class: typeof confidence === "string" ? confidence : null,
      // float32 noise of the source (2.5899999 is 2.59)
      frp: frp === null ? null : Number(frp.toFixed(2)),
      in_series_cells: inSeriesCells ? 1 : 0,
      ...status(month),
    }),
  );
  const gaps = data.missing.map((month) =>
    line({ record_type: "month_without_raw_detections", acq_date: month, ...status(month) }),
  );
  return [CSV_COLUMNS.join(","), ...rows, ...gaps].join("\n") + "\n";
}
