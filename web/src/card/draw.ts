// Draws the 1200 x 630 card on a canvas with the tokens of the current theme (docs/design.md). No alert styling:
// flags are neutral chips, and the only colors are the calendar ramp and the accent outline of the chosen month.
import { wrapText } from "../charts/dashboard-export";
import { sequentialColor } from "../charts/scales";
import { colors, type ThemeName } from "../theme/tokens";
import type { CardModel } from "./model";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
const PAD = 48;
const LEFT_WIDTH = 480;
const HEAT_X = 576;
const SANS = '"IBM Plex Sans", system-ui, sans-serif';
const MONO = '"IBM Plex Mono", ui-monospace, monospace';

export const sans = (weight: 400 | 500 | 600, size: number) => `${weight} ${size}px ${SANS}`;
export const mono = (size: number) => `500 ${size}px ${MONO}`;

export type Measure = (text: string, font: string) => number;

/** Largest size (from `max` down to `min`) at which `text` fits `width` in one line; else wrapped at `min`. */
export function fitText(
  text: string,
  width: number,
  max: number,
  min: number,
  font: (size: number) => string,
  measure: Measure,
): { size: number; lines: string[] } {
  for (let size = max; size >= min; size -= 2) {
    if (measure(text, font(size)) <= width) return { size, lines: [text] };
  }
  return { size: min, lines: wrapText(text, width, (t) => measure(t, font(min))) };
}

type Context = Pick<
  CanvasRenderingContext2D,
  "fillRect" | "strokeRect" | "fillText" | "measureText" | "font" | "fillStyle" | "strokeStyle" | "lineWidth" | "textBaseline" | "textAlign"
>;

/** Month initials, January first, in the card's language. */
export function monthInitials(lang: string): string[] {
  const f = new Intl.DateTimeFormat(lang, { month: "narrow", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => f.format(Date.UTC(2001, i, 1)));
}

export function drawCard(ctx: Context, card: CardModel, theme: ThemeName, lang: string): void {
  const c = colors[theme];
  const measure: Measure = (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const text = (value: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left") => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
    ctx.textAlign = "left";
  };
  /** Text in at most the room given, shrinking and then wrapping; returns the y below it. */
  const block = (value: string, x: number, y: number, width: number, max: number, min: number, font: (s: number) => string, color: string) => {
    const fit = fitText(value, width, max, min, font, measure);
    const height = Math.round(fit.size * 1.25);
    fit.lines.forEach((line, i) => text(line, x, y + i * height, font(fit.size), color));
    return y + fit.lines.length * height;
  };

  ctx.textBaseline = "top";
  ctx.fillStyle = c.surface;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  const full = CARD_WIDTH - PAD * 2;
  let y = block(card.project, PAD, 36, full, 22, 16, (s) => sans(400, s), c.muted);
  y = block(card.area, PAD, y + 8, full, 52, 30, (s) => sans(600, s), c.text);
  const top = block(card.month, PAD, y + 2, full, 30, 20, (s) => sans(400, s), c.text) + 24;

  // Left column: the figure, its flags and the comparison.
  y = block(card.countLabel, PAD, top, LEFT_WIDTH, 22, 16, (s) => sans(400, s), c.muted) + 4;
  const column = LEFT_WIDTH / card.figures.length;
  const labelled = card.figures.some((f) => f.label);
  card.figures.forEach((figure, i) => {
    const x = PAD + i * column;
    if (figure.label) text(figure.label, x, y, sans(500, 20), c.muted);
    block(figure.value, x, y + (labelled ? 26 : 0), column - 16, labelled ? 68 : 96, 36, mono, c.text);
  });
  y += labelled ? 116 : 122;
  let x = PAD;
  for (const flag of card.flags) {
    const width = Math.ceil(measure(flag, sans(500, 24))) + 28;
    ctx.fillStyle = c.raised;
    ctx.fillRect(x, y, width, 40);
    text(flag, x + 14, y + 8, sans(500, 24), c.text);
    x += width + 12;
  }
  if (card.flags.length) y += 54;
  for (const line of card.comparison) y = block(line, PAD, y, LEFT_WIDTH, 24, 16, (s) => sans(400, s), c.text) + 2;

  // Right column: year x month heatmap.
  const width = CARD_WIDTH - PAD - HEAT_X;
  const gridTop = block(card.heatmapTitle, HEAT_X, top, width, 22, 16, (s) => sans(400, s), c.muted) + 8;
  const years = card.grid.years;
  const gridX = HEAT_X + 24;
  const cellW = (CARD_WIDTH - PAD - gridX) / Math.max(years.length, 1);
  const cellH = 18;
  monthInitials(lang).forEach((initial, m) => text(initial, HEAT_X, gridTop + m * cellH + 1, sans(400, 14), c.muted));
  years.forEach((year, i) => {
    for (let month = 1; month <= 12; month++) {
      const ym = `${year}-${String(month).padStart(2, "0")}`;
      const color = sequentialColor(card.grid.cells.get(ym)?.value, card.grid.max, theme);
      const cx = gridX + i * cellW;
      const cy = gridTop + (month - 1) * cellH;
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(cx, cy, cellW - 2, cellH - 2);
      } else {
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.strokeRect(cx + 0.5, cy + 0.5, cellW - 3, cellH - 3);
      }
    }
  });
  if (card.ym) {
    const i = years.indexOf(Number(card.ym.slice(0, 4)));
    if (i >= 0) {
      const cx = gridX + i * cellW - 2;
      const cy = gridTop + (Number(card.ym.slice(5)) - 1) * cellH - 2;
      // Accent mark with a casing outline, as on the map and charts.
      ctx.strokeStyle = c.casing;
      ctx.lineWidth = 5;
      ctx.strokeRect(cx, cy, cellW + 2, cellH + 2);
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cellW + 2, cellH + 2);
    }
  }
  const below = gridTop + 12 * cellH + 4;
  // First and last year, and every fifth one that does not touch them.
  years.forEach((year, i) => {
    const last = years.length - 1;
    if (i === 0 || i === last || (year % 5 === 0 && i * cellW > 48 && (last - i) * cellW > 48)) {
      const align = i === last ? "right" : "left";
      text(String(year), gridX + (i === last ? (i + 1) * cellW : i * cellW), below, mono(14), c.muted, align);
    }
  });
  const legendY = below + 26;
  for (let i = 0; i < 100; i++) {
    ctx.fillStyle = sequentialColor(i, 99, theme)!;
    ctx.fillRect(gridX + 16 + i * 1.6, legendY + 2, 1.8, 12);
  }
  text("0", gridX, legendY, mono(14), c.muted);
  text(card.legendMax, gridX + 184, legendY, mono(14), c.muted);
  ctx.strokeStyle = c.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(gridX + 300, legendY + 2, 12, 12);
  text(card.noData, gridX + 320, legendY, sans(400, 14), c.muted);

  // Footer, stacked from the bottom: notes, source and period, author.
  const footer = [...card.notes, card.source, card.author];
  const lines = footer.flatMap((value) => fitText(value, full, 18, 16, (s) => sans(400, s), measure).lines);
  const size = lines.every((line) => measure(line, sans(400, 18)) <= full) ? 18 : 16;
  lines.forEach((line, i) => text(line, PAD, CARD_HEIGHT - 24 - (lines.length - i) * 22, sans(400, size), c.muted));
}

/** Draws once the web fonts have loaded (a failed font request falls back to the system font). */
export async function renderCard(card: CardModel, theme: ThemeName, lang: string): Promise<Blob> {
  if (document.fonts) {
    const sample = [card.project, card.area, card.month, card.source, card.author, ...card.flags, ...card.notes].join(" ");
    await Promise.allSettled(
      [sans(400, 18), sans(500, 24), sans(600, 52), mono(96)].map((font) => document.fonts.load(font, `${sample} 0123456789`)),
    );
    await document.fonts.ready;
  }
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  drawCard(ctx, card, theme, lang);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("png encoding failed");
  return blob;
}
