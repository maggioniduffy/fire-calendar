import { describe, expect, it } from "vitest";
import es from "../i18n/es";
import en from "../i18n/en";
import { earlyViirsEq, estimateCase, modisScale, sourceLevelText, statusView } from "./monthStatus";

describe("sourceLevelText", () => {
  it("names one level in plain words", () => {
    expect(sourceLevelText({ source_level: "nrt", source_levels: "nrt" }, es)).toBe(es.status.levels.nrt);
    expect(sourceLevelText({ source_level: "country-sp" }, en)).toBe(en.status.levels["country-sp"]);
  });
  it("joins every level of a mixed month, in order", () => {
    expect(sourceLevelText({ source_level: "mixed", source_levels: "api-sp+nrt" }, en)).toBe(
      `${en.status.levels["api-sp"]} + ${en.status.levels.nrt}`,
    );
  });
  it("is empty without level and keeps unknown codes", () => {
    expect(sourceLevelText({}, es)).toBe("");
    expect(sourceLevelText({ source_level: null, source_levels: null }, es)).toBe("");
    expect(sourceLevelText({ source_levels: "x-new" }, es)).toBe("x-new");
  });
});

describe("statusView", () => {
  it("flags provisional months only when the payload says so", () => {
    expect(statusView({ provisional: true, source_level: "nrt" }, "viirs_eq", es).provisional).toBe(true);
    expect(statusView({ provisional: false }, "viirs_eq", es).provisional).toBe(false);
    expect(statusView({}, "viirs_eq", es).provisional).toBe(false);
    expect(statusView(null, "viirs_eq", es)).toEqual({ provisional: false, sourceText: "", drift: false });
  });
  it("shows drift only in the scales that include MODIS", () => {
    const row = { modis_drift: true };
    expect(statusView(row, "modis_eq", es).drift).toBe(true);
    expect(statusView(row, "reported", es).drift).toBe(true);
    expect(statusView(row, "viirs_eq", es).drift).toBe(false);
    expect(statusView({ modis_drift: false }, "modis_eq", es).drift).toBe(false);
    expect(modisScale("viirs_eq")).toBe(false);
  });
});

describe("earlyViirsEq", () => {
  it("is true only for estimated VIIRS-eq months before 2002-08", () => {
    expect(earlyViirsEq("viirs_eq", "estimated", 2001, 9)).toBe(true);
    expect(earlyViirsEq("viirs_eq", "estimated", 2002, 7)).toBe(true);
    expect(earlyViirsEq("viirs_eq", "estimated", 2002, 8)).toBe(false);
    expect(earlyViirsEq("viirs_eq", "estimated", 2003, 1)).toBe(false);
    expect(earlyViirsEq("viirs_eq", "observed", 2001, 9)).toBe(false);
    expect(earlyViirsEq("viirs_eq", "none", 2001, 9)).toBe(false);
    expect(earlyViirsEq("modis_eq", "estimated", 2001, 9)).toBe(false);
    expect(earlyViirsEq("reported", "estimated", 2001, 9)).toBe(false);
  });
});

describe("estimateCase", () => {
  // Rows as series.build_series shapes them in the real export.
  const row = (viirs_eq_status: "observed" | "estimated", modis_eq_status: "observed" | "estimated", viirs_reported: number | null) => ({
    viirs_eq_status,
    modis_eq_status,
    viirs_reported,
  });
  const jan2012 = row("estimated", "observed", null);
  const noaa = row("estimated", "observed", 105.49); // 2026-07, 2026-11
  const oct2026 = row("observed", "estimated", 812); // 2026-10

  it("tells VIIRS-eq from MODIS apart from VIIRS-eq from another VIIRS satellite", () => {
    expect(estimateCase("viirs_eq", jan2012)).toBe("from-modis");
    expect(estimateCase("viirs_eq", noaa)).toBe("from-viirs-satellite");
    expect(estimateCase("modis_eq", jan2012)).toBeNull();
    expect(estimateCase("modis_eq", noaa)).toBeNull();
  });
  it("names MODIS-eq estimated from VIIRS", () => {
    expect(estimateCase("modis_eq", oct2026)).toBe("modis-from-viirs");
    expect(estimateCase("viirs_eq", oct2026)).toBeNull();
  });
  it("flags only the scaled VIIRS figure in the reported view", () => {
    expect(estimateCase("reported", noaa)).toBe("from-viirs-satellite");
    expect(estimateCase("reported", jan2012)).toBeNull();
    expect(estimateCase("reported", oct2026)).toBeNull();
    expect(estimateCase("viirs_eq", null)).toBeNull();
  });
});
