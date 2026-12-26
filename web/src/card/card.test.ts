import { describe, expect, it } from "vitest";
import type { CalendarPayload, MonthRow, StatsPayload } from "../api/types";
import { catalogues, type Lang } from "../i18n";
import { CARD_HEIGHT, CARD_WIDTH, drawCard, fitText } from "./draw";
import { buildCardModel } from "./model";

/** Wide estimate of IBM Plex: 0.62 em per character. */
const widthOf = (text: string, font: string) => text.length * Number(/(\d+)px/.exec(font)![1]) * 0.62;

const row = (year: number, month: number, extra: Partial<MonthRow> = {}): MonthRow => ({
  year, month, modis_reported: 1234567, viirs_reported: 2345678, modis_eq: 1234567, viirs_eq: 2345678, cells: 1,
  modis_eq_status: "observed", viirs_eq_status: "observed", ...extra,
}); // prettier-ignore

const months = Array.from({ length: 27 * 12 }, (_, i) => row(2000 + Math.floor(i / 12), (i % 12) + 1));
months[months.length - 1] = row(2026, 12, { viirs_eq_status: "estimated", provisional: true, modis_drift: true });

const calendar = { scale: "viirs_eq", months, meta: {} } as unknown as CalendarPayload;
const stats = {
  meta: { period: "2000-01-01/2026-12-31", calibration_version: "sf-2026.11.2" },
  climatology: { months: [] },
  anomaly: { ref: { year: 2026, month: 12 }, value: 2345678, median: 1234567, pct_anomaly: 12.5, percentile: 100 },
} as unknown as StatsPayload;

const card = (lang: Lang, scale: "viirs_eq" | "reported" = "viirs_eq") =>
  buildCardModel({
    calendar, stats, scale, lang, t: catalogues[lang], boundaries: true,
    areaName: "Libertador General San Martín, Ciudad Autónoma de Buenos Aires",
  }); // prettier-ignore

function draw(model: ReturnType<typeof card>, lang: Lang) {
  const texts: { text: string; x0: number; x1: number; y0: number; y1: number }[] = [];
  const ctx = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textBaseline: "top", textAlign: "left",
    fillRect: () => {}, strokeRect: () => {},
    measureText(text: string) { return { width: widthOf(text, this.font) } as TextMetrics; },
    fillText(text: string, x: number, y: number) {
      const width = widthOf(text, this.font);
      const x0 = this.textAlign === "right" ? x - width : x;
      texts.push({ text, x0, x1: x0 + width, y0: y, y1: y + Number(/(\d+)px/.exec(this.font)![1]) });
    },
  }; // prettier-ignore
  drawCard(ctx as never, model, "light", lang);
  return texts;
}

describe("fitText", () => {
  const font = (s: number) => `400 ${s}px x`;
  it("keeps the largest size that fits, shrinks, and wraps only at the minimum", () => {
    expect(fitText("abc", 1000, 40, 20, font, widthOf)).toEqual({ size: 40, lines: ["abc"] });
    expect(fitText("abcdefghij", 200, 40, 20, font, widthOf)).toEqual({ size: 32, lines: ["abcdefghij"] });
    const wrapped = fitText("uno dos tres cuatro cinco seis", 150, 40, 20, font, widthOf);
    expect(wrapped.size).toBe(20);
    expect(wrapped.lines.length).toBeGreaterThan(1);
    expect(wrapped.lines.join(" ")).toBe("uno dos tres cuatro cinco seis");
  });
});

describe.each(["es", "en"] as const)("card (%s)", (lang) => {
  const t = catalogues[lang].card;

  it.each(["viirs_eq", "reported"] as const)("keeps every text inside the card and unoverlapped (%s)", (scale) => {
    const texts = draw(card(lang, scale), lang);
    for (const a of texts) {
      expect(a.x0, a.text).toBeGreaterThanOrEqual(0);
      expect(a.x1, a.text).toBeLessThanOrEqual(CARD_WIDTH);
      expect(a.y1, a.text).toBeLessThanOrEqual(CARD_HEIGHT);
      for (const b of texts) {
        if (a !== b) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1, `${a.text} / ${b.text}`).toBe(false);
      }
    }
  });

  it("shows the estimated and provisional flags, in the drawing and the alt text", () => {
    const model = card(lang);
    expect(model.flags).toEqual([t.estimated, t.provisional]);
    const drawn = draw(model, lang).map((x) => x.text);
    expect(drawn).toContain(t.estimated);
    expect(drawn).toContain(t.provisional);
    expect(model.alt).toContain(`(${t.estimated}, ${t.provisional})`);
    expect(model.alt).toContain("Libertador General San Martín");
    expect(model.source).toContain("sf-2026.11.2");
    expect(model.notes).toContain(t.mixed);
  });

  it("reports per-sensor counts without a median comparison", () => {
    const model = card(lang, "reported");
    expect(model.figures.map((f) => f.label)).toEqual(["MODIS", "VIIRS"]);
    expect(model.comparison).toEqual([]);
  });
});
