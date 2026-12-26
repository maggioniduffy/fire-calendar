import { describe, expect, it } from "vitest";
import { periodText } from "./areaCells";

describe("period in the maps CSV", () => {
  it("tells a season from the continuous range with the same ends", () => {
    const period = { start: "2013-07", end: "2014-10" };
    expect(periodText({ period: { start: "2013-05", end: "2013-05" } })).toBe("2013-05");
    expect(periodText({ period, selection: { kind: "range", ...period } })).toBe("2013-07/2014-10");
    expect(periodText({ period, selection: { kind: "season", months: [7, 8, 9, 10], years: [2013, 2014] } })).toBe("2013/2014 months 7 8 9 10");
  });
});
