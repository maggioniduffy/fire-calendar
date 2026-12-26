import { describe, expect, it } from "vitest";
import { bandPaths } from "./link";

describe("bandPaths", () => {
  const p = (x: number) => ({ x, hi: 1, lo: 5 });
  it("does not bridge months without a band", () => {
    expect(bandPaths([p(0), p(1), null, null, p(9), p(10)])).toEqual(["M0.0 1.0L1.0 1.0L1.0 5.0L0.0 5.0Z", "M9.0 1.0L10.0 1.0L10.0 5.0L9.0 5.0Z"]);
  });
  it("gives a single month a visible width", () => {
    expect(bandPaths([null, p(4), null], 2)).toEqual(["M3.0 1.0L5.0 1.0L5.0 5.0L3.0 5.0Z"]);
  });
  it("draws nothing without a band", () => {
    expect(bandPaths([null, null])).toEqual([]);
  });
});
