import { describe, expect, it, vi } from "vitest";
import type { RainPayload } from "../api/types";
import { createStaticClient } from "../api/staticClient";
import { formatSpi, rainAt, spiClass } from "./rain";
import { initialSelection, selectionReducer, toRainRequest } from "./selection";

/** SYNTHETIC: rainfall 2000-10 to 2001-02, February without a value. */
const rain: RainPayload = {
  meta: { source: "SYNTHETIC", license: "none", doi: "none", url: "", units: "mm", reference: "1991-2020", note_es: "", note_en: "" },
  n_cells: 1,
  period: { start: "2000-10", end: "2001-02" },
  mm: [1, 20, 30, 0, null],
  spi3: {
    values: [null, -1.6, 0.4, 2.5, null],
    arid: [false, false, false, false, false, false, false, false, false, false, true, false],
    no_spi: [null, null, null, null, null, null, "x", null, null, null, null, null],
  },
  spi6: { values: [null, null, null, null, null], arid: Array(12).fill(false), no_spi: Array(12).fill(null) },
};

describe("spiClass", () => {
  it.each([
    [-3, "muchLess"],
    [-2.5, "muchLess"],
    [-1.5, "muchLess"],
    [-1.49, "less"],
    [-1, "less"],
    [-0.99, "near"],
    [0, "near"],
    [0.99, "near"],
    [1, "more"],
    [1.49, "more"],
    [1.5, "muchMore"],
    [2.5, "muchMore"],
    [3, "muchMore"],
  ])("%s is %s", (value, expected) => expect(spiClass(value)).toBe(expected));
});

describe("rainAt", () => {
  it("aligns a month by date, not by position in the fire period", () => {
    expect(rainAt(rain, 2000, 11)).toMatchObject({ mm: 20, spi3: -1.6, arid: true, afterEnd: false });
    expect(rainAt(rain, 2001, 1)).toMatchObject({ mm: 0, spi3: 2.5, arid: false });
  });

  it("gives no value for a missing month, and says when it is later than the rainfall", () => {
    expect(rainAt(rain, 2001, 2)).toMatchObject({ mm: null, spi3: null, afterEnd: false });
    expect(rainAt(rain, 2001, 3)).toMatchObject({ mm: null, spi3: null, afterEnd: true });
    expect(rainAt(rain, 1999, 1)).toMatchObject({ mm: null, spi3: null, afterEnd: false });
  });

  it("marks a calendar month that never has an SPI", () => {
    expect(rainAt(rain, 2000, 7).noSpi).toBe(true);
    expect(rainAt(rain, 2000, 11).noSpi).toBe(false);
  });
});

it("formatSpi: sign, two decimals, and the clipped ends as bounds", () => {
  expect(formatSpi(-1.72, "es")).toBe("−1,72");
  expect(formatSpi(0.4, "en")).toBe("+0.40");
  expect(formatSpi(-3, "es")).toBe("≤ −3");
  expect(formatSpi(3, "en")).toBe("≥ +3");
});

it("the rainfall request carries the area only: no series, period or month", () => {
  expect(toRainRequest(initialSelection)).toEqual({ preset: "cordoba" });
  const circle = selectionReducer(
    { ...initialSelection, scale: "modis_eq", month: "2001-01" },
    { type: "setCircle", lat: -31, lon: -64, radiusKm: 50, source: "manual" },
  );
  expect(toRainRequest(circle)).toEqual({ area: { type: "circle", lat: -31, lon: -64, radius_km: 50 } });
});

describe("static client", () => {
  const client = (manifest: object) => {
    const fetchFn = vi.fn(async (url: unknown) => {
      const body = String(url).endsWith("manifest.json") ? manifest : rain;
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    });
    return { fetchFn, client: createStaticClient("/data", fetchFn as typeof fetch) };
  };

  it("reads rain/{id}.json when the manifest announces rainfall", async () => {
    const { client: c, fetchFn } = client({ rain: { available: true } });
    await expect(c.postRain({ region: "p-x" })).resolves.toMatchObject({ mm: rain.mm });
    expect(fetchFn.mock.calls.map((a) => a[0])).toContain("/data/rain/p-x.json");
  });

  it("answers 404 for an old export, without asking for the file", async () => {
    const { client: c, fetchFn } = client({});
    await expect(c.postRain({ region: "p-x" })).rejects.toMatchObject({ status: 404 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
