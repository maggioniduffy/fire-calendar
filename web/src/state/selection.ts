import type { ApiScale, BBox, CalendarRequest, CellsRequest, RainRequest, StatsRequest } from "../api/types";

/** [lon, lat] */
export type LonLat = [number, number];

export type Area =
  | { kind: "preset"; id: "cordoba" }
  /** Static mode (SA7.2): a province or department of `areas.json`. */
  | { kind: "region"; id: string }
  | { kind: "circle"; lat: number; lon: number; radiusKm: number; source: "manual" | "geolocation" }
  | { kind: "polygon"; vertices: LonLat[] };

/**
 * Series choice. The API (`CalendarRequest.scale`) only knows `viirs_eq` and `modis_eq`: "reported" (per-sensor
 * counts, SA4.5) is kept in state and requests `viirs_eq`, whose `/calendar` months already carry both reported
 * columns (no extra request; the inspector reads them per sensor).
 */
export type UiScale = "viirs_eq" | "modis_eq" | "reported";

/** Months "YYYY-MM"; both optional (the backend clips to the layer period). */
export interface Period {
  start?: string;
  end?: string;
}

export type AreaError = "invalid" | "radius" | "outside" | "vertices" | "size";

export interface DrawState {
  active: boolean;
  vertices: LonLat[];
  error: AreaError | null;
}

export interface SelectionState {
  area: Area;
  period: Period;
  scale: UiScale;
  /** Chosen month "YYYY-MM" (SA4.3+). */
  month: string | null;
  mapPeriod: MapPeriod;
  calendarPeriod?: Period;
  draw: DrawState;
}

export type MapPeriod = { kind: "month" } | { kind: "range"; start: string; end: string } | { kind: "season"; months: number[]; years: [number, number] };

// Limits copied from backend/src/firecal/stages/calendar/area.py.
export const MIN_RADIUS_KM = 5;
export const MAX_RADIUS_KM = 500;
export const MIN_AREA_KM2 = 100;
export const MAX_AREA_KM2 = 3_000_000;
export const DEFAULT_RADIUS_KM = 230;
/** [lat_min, lat_max, lon_min, lon_max] of the data domain. */
export const ARG_BBOX = [-56, -21, -74, -53] as const;
const KM_PER_DEG_LAT = 111.195;
const EARTH_RADIUS_KM = 6371.0088;

type Box = readonly [number, number, number, number];

function intersectsArg([latMin, latMax, lonMin, lonMax]: Box): boolean {
  const a = ARG_BBOX;
  return !(latMax < a[0] || latMin > a[1] || lonMax < a[2] || lonMin > a[3]);
}

export function circleBox(lat: number, lon: number, radiusKm: number): Box {
  const dlat = radiusKm / KM_PER_DEG_LAT;
  const dlon = radiusKm / (KM_PER_DEG_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 1e-6));
  return [Math.max(lat - dlat, -90), Math.min(lat + dlat, 90), Math.max(lon - dlon, -180), Math.min(lon + dlon, 180)];
}

/** Same rules as `CircleArea` in the backend; null when valid. */
export function validateCircle(lat: number, lon: number, radiusKm: number): AreaError | null {
  if (![lat, lon, radiusKm].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return "invalid";
  if (radiusKm < MIN_RADIUS_KM || radiusKm > MAX_RADIUS_KM) return "radius";
  return intersectsArg(circleBox(lat, lon, radiusKm)) ? null : "outside";
}

/** Cylindrical equal-area shoelace, as `_ring_area_km2` in the backend. Ring is not closed here. */
export function polygonAreaKm2(vertices: LonLat[]): number {
  let s = 0;
  for (let i = 0; i < vertices.length; i++) {
    const [lon1, lat1] = vertices[i];
    const [lon2, lat2] = vertices[(i + 1) % vertices.length];
    s += ((lon1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) - ((lon2 * Math.PI) / 180) * Math.sin((lat1 * Math.PI) / 180);
  }
  return (Math.abs(s) / 2) * EARTH_RADIUS_KM ** 2;
}

export function validatePolygon(vertices: LonLat[]): AreaError | null {
  if (vertices.length < 3) return "vertices";
  const lats = vertices.map((v) => v[1]);
  const lons = vertices.map((v) => v[0]);
  if (!intersectsArg([Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)])) return "outside";
  const km2 = polygonAreaKm2(vertices);
  return km2 < MIN_AREA_KM2 || km2 > MAX_AREA_KM2 ? "size" : null;
}

/** Parses a user-typed number ("-31,4" and "-31.4" both work); null when it is not one. */
export function parseNumber(text: string): number | null {
  const s = text.trim().replace(",", ".");
  if (s === "" || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return Number(s);
}

const round = (v: number, digits: number) => Number(v.toFixed(digits));

export const emptyDraw: DrawState = { active: false, vertices: [], error: null };

export const initialSelection: SelectionState = {
  area: { kind: "preset", id: "cordoba" },
  period: {},
  scale: "viirs_eq",
  month: null,
  mapPeriod: { kind: "month" },
  draw: emptyDraw,
};

/** Initial selection with another default area (static mode: the manifest's `default_area`). */
export function withDefaultArea(area: Area, base: SelectionState = initialSelection): SelectionState {
  return { ...base, area };
}

export type SelectionAction =
  | { type: "setRegion"; id: string }
  | { type: "setPreset" }
  | { type: "setCircle"; lat: number; lon: number; radiusKm: number; source: "manual" | "geolocation" }
  | { type: "drawStart" }
  | { type: "drawVertex"; vertex: LonLat }
  | { type: "drawFinish" }
  | { type: "drawCancel" }
  | { type: "setPeriod"; period: Period }
  | { type: "setScale"; scale: UiScale }
  | { type: "setMonth"; month: string | null }
  | { type: "setMapMonth" }
  | { type: "setMapRange"; start: string; end: string }
  | { type: "setMapSeason"; months: number[]; years: [number, number] }
  | { type: "setCalendarPeriod"; period: Period };

export function selectionReducer(state: SelectionState, action: SelectionAction): SelectionState {
  switch (action.type) {
    case "setPreset":
      return { ...state, area: initialSelection.area, draw: emptyDraw };
    case "setRegion":
      return { ...state, area: { kind: "region", id: action.id }, draw: emptyDraw };
    case "setCircle": {
      if (validateCircle(action.lat, action.lon, action.radiusKm)) return state;
      const digits = action.source === "geolocation" ? 2 : 4; // ~1 km: enough for a 230 km circle
      const { lat, lon, radiusKm, source } = action;
      return { ...state, area: { kind: "circle", lat: round(lat, digits), lon: round(lon, digits), radiusKm, source }, draw: emptyDraw };
    }
    case "drawStart":
      return { ...state, draw: { active: true, vertices: [], error: null } };
    case "drawVertex":
      if (!state.draw.active) return state;
      return {
        ...state,
        draw: { ...state.draw, error: null, vertices: [...state.draw.vertices, [round(action.vertex[0], 4), round(action.vertex[1], 4)]] },
      };
    case "drawFinish": {
      if (!state.draw.active) return state;
      const error = validatePolygon(state.draw.vertices);
      if (error) return { ...state, draw: { ...state.draw, error } };
      return { ...state, area: { kind: "polygon", vertices: state.draw.vertices }, draw: emptyDraw };
    }
    case "drawCancel":
      return { ...state, draw: emptyDraw };
    case "setPeriod":
      return { ...state, period: action.period };
    case "setScale":
      return { ...state, scale: action.scale };
    case "setMonth":
      return { ...state, month: action.month };
    case "setMapMonth":
      return { ...state, mapPeriod: { kind: "month" } };
    case "setMapRange": {
      const a = MONTH_PATTERN.test(action.start) ? action.start : state.month;
      const b = MONTH_PATTERN.test(action.end) ? action.end : state.month;
      if (!a || !b) return state;
      const clip = (value: string) => state.calendarPeriod?.start && value < state.calendarPeriod.start ? state.calendarPeriod.start : state.calendarPeriod?.end && value > state.calendarPeriod.end ? state.calendarPeriod.end : value;
      const [start, end] = [clip(a), clip(b)].sort();
      if (start > end) return state;
      return { ...state, mapPeriod: { kind: "range", start, end } };
    }
    case "setMapSeason": {
      const months = [...new Set(action.months.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12))].sort((a, b) => a - b);
      if (!months.length) return state;
      let years: [number, number] = action.years[0] <= action.years[1] ? action.years : [action.years[1], action.years[0]];
      const minYear = state.calendarPeriod?.start ? Number(state.calendarPeriod.start.slice(0, 4)) : Number.MIN_SAFE_INTEGER;
      const maxYear = state.calendarPeriod?.end ? Number(state.calendarPeriod.end.slice(0, 4)) : Number.MAX_SAFE_INTEGER;
      years = [Math.min(maxYear, Math.max(minYear, years[0])), Math.min(maxYear, Math.max(minYear, years[1]))].sort((a, b) => a - b) as [number, number];
      if (years[0] > years[1]) return state;
      return { ...state, mapPeriod: { kind: "season", months, years } };
    }
    case "setCalendarPeriod":
      return { ...state, calendarPeriod: action.period };
  }
}

/** The API scale for a UI scale ("reported" requests viirs_eq: same answer, read per sensor). */
export function apiScale(scale: UiScale): ApiScale {
  return scale === "modis_eq" ? "modis_eq" : "viirs_eq";
}

/** Body shared by /calendar and /stats for the current selection. */
export function toRequest(state: SelectionState): CalendarRequest {
  const { area, period } = state;
  const base: CalendarRequest = { scale: apiScale(state.scale) };
  if (period.start) base.start = period.start;
  if (period.end) base.end = period.end;
  if (area.kind === "preset") return { ...base, preset: area.id };
  if (area.kind === "region") return { ...base, region: area.id };
  if (area.kind === "circle") {
    return { ...base, area: { type: "circle", lat: area.lat, lon: area.lon, radius_km: area.radiusKm } };
  }
  const ring = [...area.vertices, area.vertices[0]];
  return { ...base, area: { type: "polygon", geojson: { type: "Polygon", coordinates: [ring] } } };
}

/** Body of /rain: the area alone (the whole rainfall period comes back, whatever the series or month). */
export function toRainRequest(state: SelectionState): RainRequest {
  const { area, preset, region } = toRequest(state);
  return area ? { area } : region ? { region } : { preset };
}

/**
 * Same body plus `ref` (the chosen month) so the anomaly and key figures describe it; unset = latest month.
 * `latest` (end of the calendar period, once known) lets the default month reuse the request without `ref`.
 */
export function toStatsRequest(state: SelectionState, latest?: string | null): StatsRequest {
  const base = toRequest(state);
  return state.month && state.month !== latest ? { ...base, ref: state.month } : base;
}

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Initial state from the URL query: `?month=YYYY-MM` opens the inspector on that month (shareable; also lets e2e pick one). */
export function selectionFromSearch(search: string, base: SelectionState = initialSelection): SelectionState {
  const params = new URLSearchParams(search);
  const month = params.get("month");
  let state = month && MONTH_PATTERN.test(month) ? { ...base, month } : base;
  const range = params.get("range")?.match(/^(\d{4}-\d{2})\.\.(\d{4}-\d{2})$/);
  if (range && MONTH_PATTERN.test(range[1]) && MONTH_PATTERN.test(range[2])) state = selectionReducer(state, { type: "setMapRange", start: range[1], end: range[2] });
  const season = params.get("season")?.match(/^([0-9,]+)@(\d{4})\.\.(\d{4})$/);
  if (season) state = selectionReducer(state, { type: "setMapSeason", months: season[1].split(",").map(Number), years: [Number(season[2]), Number(season[3])] });
  return state;
}

/** Body of /cells and /detections: the area and scale of the selection plus the chosen month; null until set. */
export function toCellsRequest(state: SelectionState, bbox?: BBox): CellsRequest | null {
  if (!state.month) return null;
  const { area, preset, region, scale } = toRequest(state);
  const where = area ? { area } : region ? { region } : { preset };
  const mode = state.mapPeriod ?? { kind: "month" as const };
  const body: CellsRequest = mode.kind === "month" ? { ...where, scale, month: state.month } : mode.kind === "range" ? { ...where, scale, start: mode.start, end: mode.end } : { ...where, scale, months: mode.months, years: mode.years };
  return bbox ? { ...body, bbox } : body;
}

/** [west, south, east, north] of the selected area, for fitting the map. */
export function areaBounds(
  area: Area,
  cordoba: readonly [number, number, number, number],
  regionBBox?: BBox | null,
): [number, number, number, number] {
  if (area.kind === "preset") return [...cordoba];
  if (area.kind === "region") return regionBBox ? [regionBBox[2], regionBBox[0], regionBBox[3], regionBBox[1]] : [...cordoba];
  if (area.kind === "circle") {
    const [latMin, latMax, lonMin, lonMax] = circleBox(area.lat, area.lon, area.radiusKm);
    return [lonMin, latMin, lonMax, latMax];
  }
  const lons = area.vertices.map((v) => v[0]);
  const lats = area.vertices.map((v) => v[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/** Ring [lon, lat] approximating a circle (for the outline polygon); 64 segments. */
export function circleRing(lat: number, lon: number, radiusKm: number, n = 64): LonLat[] {
  const dlat = radiusKm / KM_PER_DEG_LAT;
  const dlon = radiusKm / (KM_PER_DEG_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 1e-6));
  const ring: LonLat[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([lon + dlon * Math.cos(a), lat + dlat * Math.sin(a)]);
  }
  return [...ring, ring[0]];
}
