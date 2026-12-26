import { describe, expect, it } from "vitest";
import { burnedFixture } from "../../e2e/burned-fixture";
import type { BurnedPayload } from "../api/burned";
import { burnedMonth, formatKm2, formatShare, medianOf } from "./burnedModel";

const p = burnedFixture({ start: "2000-11", end: "2026-10", km2: { "2020-07": 0 }, unmapped: { "2020-08": 0.3, "2020-09": 0.6 } }) as BurnedPayload;

describe("burnedMonth", () => {
  it("tells apart a zero, a partial month, a month without value and one not published yet", () => {
    expect(burnedMonth(p, "2020-07")).toEqual({ km2: 0, unmapped: 0, state: "ok" });
    expect(burnedMonth(p, "2020-08")).toMatchObject({ state: "partial", unmapped: 0.3 });
    expect(burnedMonth(p, "2020-09")).toEqual({ km2: null, unmapped: 0.6, state: "no_value" });
    expect(burnedMonth(p, "2026-11")).toEqual({ km2: null, unmapped: null, state: "not_yet" });
    expect(burnedMonth(p, "2000-10")).toEqual({ km2: null, unmapped: null, state: "no_data" });
  });

  it("takes the median of the calendar month", () => {
    expect(medianOf(p, "2026-11")).toBe(p.median[10]);
  });
});

describe("formatting", () => {
  it("keeps one decimal only under 10 km2 and never shows a small area as zero", () => {
    expect(formatKm2(0, "es")).toBe("0");
    expect(formatKm2(0.21, "es")).toBe("0,2");
    expect(formatKm2(6635.31, "es")).toBe("6.635");
    expect(formatKm2(null, "en")).toBe("—");
  });

  it("does not round a share down onto the threshold it passed", () => {
    expect(formatShare(0.104, "en")).toBe("10.4%");
    expect(formatShare(0.504, "en")).toBe("50.4%");
    expect(formatShare(0.23, "en")).toBe("23%");
  });
});
