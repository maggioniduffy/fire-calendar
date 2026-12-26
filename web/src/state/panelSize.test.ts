import { describe, expect, it } from "vitest";
import { fitSize, stepSize, type PanelLimits } from "./panelSize";

const limits: PanelLimits = { storageKey: "x", min: 240, max: () => 400, initial: () => 260, step: 16, bigStep: 64 };

describe("panel sizes", () => {
  it("closes below half of the minimum and otherwise stays within the limits", () => {
    expect([0, 119, 120, 239, 300.4, 900].map((s) => fitSize(s, limits))).toEqual([0, 0, 240, 240, 300, 400]);
  });

  it("steps through the minimum before closing, and opens at the minimum", () => {
    expect(stepSize(260, 16, limits)).toBe(276);
    expect(stepSize(250, -16, limits)).toBe(240);
    expect(stepSize(400, -300, limits)).toBe(240);
    expect(stepSize(240, -16, limits)).toBe(0);
    expect(stepSize(0, -16, limits)).toBe(0);
    expect(stepSize(0, 16, limits)).toBe(240);
    expect(stepSize(400, 16, limits)).toBe(400);
  });
});
