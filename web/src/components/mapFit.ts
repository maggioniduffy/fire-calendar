import { WebMercatorViewport } from "@deck.gl/core";

export type View = { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number };
/** A box over the canvas, in canvas pixels. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
type Insets = { left: number; right: number; top: number; bottom: number };
type Bounds = [number, number, number, number];

/** Air between the area and the edge of the canvas, or anything drawn over it. */
const GAP = 8;
/** Compact MapLibre attribution of the CARTO style: 274 x 24 px plus a 10 px margin. */
const ATTRIBUTION = { width: 284, height: 34 };

/** Boxes drawn over the canvas: the overlays that lie on it and the map attribution (bottom edge). */
export function obstacles(canvas: HTMLElement, overlays: (HTMLElement | null)[]): Rect[] {
  const c = canvas.getBoundingClientRect();
  const out: Rect[] = [];
  for (const el of overlays) {
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom) continue;
    out.push({ left: Math.round(r.left - c.left), top: Math.round(r.top - c.top), right: Math.round(r.right - c.left), bottom: Math.round(r.bottom - c.top) });
  }
  // The attribution (bottom right) appears with the basemap style, after the first fit: until it is there its usual
  // room is reserved; then it is measured (it takes two lines on a narrow map).
  const attribution = canvas.querySelector(".maplibregl-ctrl-attrib")?.getBoundingClientRect();
  const measured = attribution && attribution.height > 0 ? attribution : null;
  out.push({
    left: Math.round(measured ? measured.left - c.left : c.width - Math.min(c.width, ATTRIBUTION.width)),
    top: Math.round(measured ? measured.top - c.top : c.height - ATTRIBUTION.height),
    right: c.width,
    bottom: c.height,
  });
  return out;
}

/** Fits `bounds` [west, south, east, north] with the given insets; returns the view and the area's screen box. */
function fitWith(bounds: Bounds, width: number, height: number, padding: Insets): { view: View; box: Rect } {
  const corners: [[number, number], [number, number]] = [
    [bounds[0], bounds[1]],
    [bounds[2], bounds[3]],
  ];
  const vp = new WebMercatorViewport({ width, height }).fitBounds(corners, { padding, maxZoom: 12 });
  const view = { longitude: vp.longitude, latitude: vp.latitude, zoom: vp.zoom, pitch: 0, bearing: 0 };
  const at = new WebMercatorViewport({ ...view, width, height });
  const [left, bottom] = at.project(corners[0]);
  const [right, top] = at.project(corners[1]);
  return { view, box: { left, top, right, bottom } };
}

const overlaps = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Largest view of the area that keeps it clear of every obstacle. Each obstacle is avoided by an inset from one of
 * the two edges it touches (its own width or height); all combinations are tried, so the padding is only as
 * asymmetric as needed. When none fits (tiny canvas) the plain fit is used.
 */
export function fitView(bounds: Bounds, width: number, height: number, covers: Rect[] = []): View {
  const base = Math.floor(Math.min(24, width / 8, height / 8));
  const plain: Insets = { left: base, right: base, top: base, bottom: base };
  let options: Insets[] = [plain];
  for (const o of covers) {
    const horizontal: Partial<Insets> = o.left + o.right > width ? { right: width - o.left + GAP } : { left: o.right + GAP };
    const vertical: Partial<Insets> = o.top + o.bottom > height ? { bottom: height - o.top + GAP } : { top: o.bottom + GAP };
    options = options.flatMap((insets) =>
      [{}, horizontal, vertical].map((add) => {
        const next = { ...insets };
        for (const [side, value] of Object.entries(add) as [keyof Insets, number][]) next[side] = Math.max(next[side], Math.ceil(value));
        return next;
      }),
    );
  }
  let best: View | null = null;
  for (const insets of options) {
    if (width - insets.left - insets.right < 40 || height - insets.top - insets.bottom < 40) continue;
    const { view, box } = fitWith(bounds, width, height, insets);
    if (covers.some((o) => overlaps(box, o))) continue;
    if (!best || view.zoom > best.zoom) best = view;
  }
  return best ?? fitWith(bounds, width, height, plain).view;
}
