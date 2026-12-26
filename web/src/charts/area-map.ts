// Geometry of the small comparison maps (SA8.6): one area fitted in a box, with a scale bar. Pure.
export type LonLat = readonly [number, number];

const KM_PER_DEG = 111.32;
const HALF = 0.05; // half of a 0.1 degree cell

export interface AreaMap {
  /** Outline as an SVG path. */
  outline: string;
  cell: (lat: number, lon: number) => { x: number; y: number; width: number; height: number };
  /** Round length that fits in about a third of the box. */
  bar: { km: number; width: number };
}

/** 1, 2 or 5 times a power of ten, the largest not above `value`. */
export function roundLength(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  return ([5, 2, 1].find((m) => m * power <= value) ?? 1) * power;
}

/** Equirectangular around the middle latitude: kilometres measure the same both ways, enough for one province. */
export function fitArea(rings: readonly (readonly LonLat[])[], box: { x: number; y: number; width: number; height: number }): AreaMap {
  const lons = rings.flatMap((r) => r.map((p) => p[0]));
  const lats = rings.flatMap((r) => r.map((p) => p[1]));
  const min = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);
  const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
  const [west, east, south, north] = [min(lons), max(lons), min(lats), max(lats)];
  const shrink = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const scale = Math.min(box.width / Math.max((east - west) * shrink, 1e-6), box.height / Math.max(north - south, 1e-6));
  const left = box.x + (box.width - (east - west) * shrink * scale) / 2;
  const top = box.y + (box.height - (north - south) * scale) / 2;
  const x = (lon: number) => left + (lon - west) * shrink * scale;
  const y = (lat: number) => top + (north - lat) * scale;
  const n = (v: number) => v.toFixed(1);
  const km = roundLength(box.width / 3 / (scale / KM_PER_DEG));
  return {
    outline: rings.map((r) => `M${r.map((p) => `${n(x(p[0]))} ${n(y(p[1]))}`).join("L")}Z`).join(""),
    cell: (lat, lon) => ({ x: x(lon - HALF), y: y(lat + HALF), width: 2 * HALF * shrink * scale, height: 2 * HALF * scale }),
    bar: { km, width: (km * scale) / KM_PER_DEG },
  };
}
