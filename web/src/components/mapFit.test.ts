import { WebMercatorViewport } from "@deck.gl/core";
import { describe, expect, it } from "vitest";
import { fitView, type Rect, type View } from "./mapFit";

const CORDOBA: [number, number, number, number] = [-65.8, -35.0, -61.7, -29.5];

function areaBox(view: View, width: number, height: number): Rect {
  const vp = new WebMercatorViewport({ ...view, width, height });
  const [left, bottom] = vp.project([CORDOBA[0], CORDOBA[1]]);
  const [right, top] = vp.project([CORDOBA[2], CORDOBA[3]]);
  return { left, top, right, bottom };
}
const overlaps = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

describe("fitView", () => {
  it.each([
    [800, 360],
    [560, 500],
    [330, 400],
  ])("keeps the area inside %dx%d and clear of the boxes over it", (width, height) => {
    const covers: Rect[] = [
      { left: width - 180, top: 8, right: width - 8, bottom: 64 },
      { left: 8, top: height - 60, right: 220, bottom: height - 8 },
    ];
    const box = areaBox(fitView(CORDOBA, width, height, covers), width, height);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(width);
    expect(box.bottom).toBeLessThanOrEqual(height);
    for (const o of covers) expect(overlaps(box, o)).toBe(false);
  });

  it("does not shrink the area for boxes it never reaches", () => {
    const covers: Rect[] = [{ left: 1020, top: 8, right: 1192, bottom: 64 }];
    expect(fitView(CORDOBA, 1200, 400, covers).zoom).toBeCloseTo(fitView(CORDOBA, 1200, 400).zoom, 5);
  });
});
