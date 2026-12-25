import { describe, expect, it, vi } from "vitest";
import { csvField, CSV_COLUMNS, hotspotsCsv, inOutline } from "./hotspots";
import { createStaticClient } from "./staticClient";

// Two parts, as a multipolygon province; the second is a triangle. [lon, lat].
const outline = [
  [[-65, -32], [-64, -32], [-64, -31], [-65, -31], [-65, -32]],
  [[-63, -32], [-62, -32], [-63, -31], [-63, -32]],
];

describe("outline clip", () => {
  it("keeps points in any part and drops those between or outside them", () => {
    expect(inOutline(-64.5, -31.5, outline)).toBe(true);
    expect(inOutline(-62.8, -31.8, outline)).toBe(true);
    expect(inOutline(-63.5, -31.5, outline)).toBe(false);
    expect(inOutline(-62.1, -31.1, outline)).toBe(false); // inside the triangle's box, beyond its edge
    expect(inOutline(-64.5, -30.5, outline)).toBe(false);
  });

  it("accepts open rings", () => {
    expect(inOutline(-64.5, -31.5, [outline[0].slice(0, -1)])).toBe(true);
  });
});

describe("CSV text", () => {
  it("neutralizes formula prefixes in text and leaves negative numbers alone", () => {
    for (const bad of ["=1+1", "+1", "-2+3", "@SUM(A1)", "\tx", "\rx"]) expect(csvField(bad).replace(/^"/, "")).toMatch(/^'/);
    expect(csvField(-31.5)).toBe("-31.5");
    expect(csvField('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
    expect(csvField("a, b")).toBe('"a, b"');
    expect(csvField(null)).toBe("");
  });

  it("writes one row per detection and one per month without raw detections", () => {
    const csv = hotspotsCsv(
      {
        points: [
          { row: [-31.5, -64.5, "2020-01-03", "1705", "viirs", 4.5, "D", "nominal"], month: "2020-01", inSeriesCells: true },
          { row: [-31.6, -64.4, "2020-01-04", "0605", "modis", null, "N", 70], month: "2020-01", inSeriesCells: false },
        ],
        months: [
          { month: "2020-01", level: "api-sp+nrt", provisional: true },
          { month: "2020-02", level: "", provisional: null },
        ],
        missing: ["2020-02"],
      },
      "SOURCE, with comma",
      "2020-01/2020-02",
    );
    expect(csv.split("\n")).toEqual([
      CSV_COLUMNS.join(","),
      'detection,2020-01-03 17:05:00,2020-01-03,viirs,D,-31.5,-64.5,,nominal,4.5,1,api-sp+nrt,true,2020-01/2020-02,"SOURCE, with comma"',
      'detection,2020-01-04 06:05:00,2020-01-04,modis,N,-31.6,-64.4,70,,,0,api-sp+nrt,true,2020-01/2020-02,"SOURCE, with comma"',
      'month_without_raw_detections,,2020-02,,,,,,,,,,,2020-01/2020-02,"SOURCE, with comma"',
      "",
    ]);
  });
});

const month = (m: number, provisional = false) => ({ year: 2020, month: m, viirs_eq: 1, modis_eq: 1, provisional, source_levels: "nrt" });
const files: Record<string, unknown> = {
  "manifest.json": { detections: { available: true, tile_deg: 5 } },
  "areas.json": { areas: [{ id: "p-x", bbox: [-32, -31, -65, -62] }] },
  "areas/p-x.json": { outline, cells: [[-31.45, -64.45]] },
  "calendar/p-x/viirs_eq.json": {
    months: Array.from({ length: 12 }, (_, i) => month(i + 1, i === 0)).concat(
      Array.from({ length: 36 }, (_, i) => ({ ...month((i % 12) + 1), year: 2021 + Math.floor(i / 12) })),
    ),
  },
  "detections/2020-01/index.json": { month: "2020-01", tiles: { "-35_-65": 3, "-55_-70": 1 } },
  "detections/2020-01/-35_-65.json": [
    [-31.45, -64.45, "2020-01-05", "1200", "viirs", 1, "D", "nominal"],
    [-31.5, -63.5, "2020-01-05", "1200", "viirs", 1, "D", "nominal"], // between the two parts
    [-31.8, -62.8, "2020-01-02", "1200", "modis", 1, "D", 80],
  ],
};

function client(fetch = vi.fn(async (url: string | URL | Request) => {
  const path = String(url).replace("/data/", "");
  return path in files ? Response.json(files[path]) : new Response("no", { status: 404 });
})) {
  return { fetch, c: createStaticClient("/data", fetch as unknown as typeof globalThis.fetch) };
}

describe("static client: hot spots", () => {
  it("clips to the outline, sorts, skips tiles outside the area and reports months without detections", async () => {
    const { fetch, c } = client();
    const progress: [number, number][] = [];
    const found = await c.getHotspots({ region: "p-x", start: "2020-01", end: "2020-02" }, new AbortController().signal, (d, t) =>
      progress.push([d, t]),
    );
    expect(found.points.map((p) => [p.row[2], p.row[4], p.inSeriesCells])).toEqual([
      ["2020-01-02", "modis", false],
      ["2020-01-05", "viirs", true],
    ]);
    expect(found.missing).toEqual(["2020-02"]);
    expect(found.months).toEqual([
      { month: "2020-01", level: "nrt", provisional: true },
      { month: "2020-02", level: "nrt", provisional: false },
    ]);
    expect(progress.at(-1)).toEqual([3, 3]);
    expect(fetch.mock.calls.map((x) => x[0])).not.toContain("/data/detections/2020-01/-55_-70.json");
  });

  it("refuses more than 36 months before asking for any tile", async () => {
    const { fetch, c } = client();
    await expect(c.getHotspots({ region: "p-x", start: "2020-01", end: "2023-12" }, new AbortController().signal)).rejects.toMatchObject({
      name: "TooManyMonthsError",
      months: 48,
    });
    expect(fetch.mock.calls.filter((x) => String(x[0]).includes("detections/"))).toEqual([]);
  });

  it("fails on a tile listed in the index but missing: never a silently shorter file", async () => {
    const { c } = client(vi.fn(async (url: string | URL | Request) => {
      const path = String(url).replace("/data/", "");
      return path in files && !path.endsWith("-35_-65.json") ? Response.json(files[path]) : new Response("no", { status: 404 });
    }));
    await expect(c.getHotspots({ region: "p-x", month: "2020-01" }, new AbortController().signal)).rejects.toMatchObject({ status: 404 });
  });

  it("aborts the pending requests on cancel", async () => {
    const seen: AbortSignal[] = [];
    const ctl = new AbortController();
    const { c } = client(vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace("/data/", "");
      if (!path.startsWith("detections/")) return Promise.resolve(Response.json(files[path]));
      seen.push(init!.signal!);
      queueMicrotask(() => ctl.abort());
      return new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
    }));
    await expect(c.getHotspots({ region: "p-x", month: "2020-01" }, ctl.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.aborted)).toBe(true);
  });
});
