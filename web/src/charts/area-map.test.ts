import { describe, expect, it } from "vitest";
import { fitArea, roundLength, type LonLat } from "./area-map";

describe("comparison maps", () => {
  it("rounds the scale bar down to 1, 2 or 5 times a power of ten", () => {
    expect([1, 3, 7, 99, 100, 260].map(roundLength)).toEqual([1, 2, 5, 50, 100, 200]);
  });

  it("fits the area inside the box, north up, with the same scale both ways", () => {
    const ring: LonLat[] = [[-65, -35], [-62, -35], [-62, -30], [-65, -30], [-65, -35]];
    const m = fitArea([ring], { x: 10, y: 20, width: 200, height: 250 });
    const nw = m.cell(-30.05, -64.95);
    const se = m.cell(-34.95, -62.05);
    expect(nw.y).toBeCloseTo(20);
    expect(se.y + se.height).toBeCloseTo(270);
    expect(nw.x).toBeGreaterThanOrEqual(10);
    expect(se.x + se.width).toBeLessThanOrEqual(210);
    expect(nw.width / nw.height).toBeCloseTo(Math.cos((32.5 * Math.PI) / 180));
    // 5 degrees of latitude are 250 px, so 50 px per 111 km.
    expect(m.bar.width / m.bar.km).toBeCloseTo(50 / 111.32);
    expect(m.outline.startsWith("M")).toBe(true);
  });
});
