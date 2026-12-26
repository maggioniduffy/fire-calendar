/* global process, URL, document */
// Draws public/og-image.png (1200 x 630), the picture shown when the site's link is shared: the title over the real
// calendar of Córdoba. Usage, from web/: node scripts/og-image.mjs <static export folder>
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("@playwright/test");
const data = process.argv[2];
if (!data) throw new Error("usage: node scripts/og-image.mjs <static export folder>");

// Dark theme of src/theme/tokens.ts and dark sequential ramp of src/charts/scales.ts.
const RAMP = ["#2B2640", "#3F3470", "#5B4B9E", "#8573C8", "#B3A5E8", "#E0D9FA"];
const calendar = JSON.parse(readFileSync(join(data, "calendar/p-cordoba/viirs_eq.json"), "utf8"));
const { start, end } = calendar.period;
const [first, last] = [start, end].map((p) => Number(p.slice(0, 4)));
const values = new Map(calendar.months.map((m) => [`${m.year}-${m.month}`, m.viirs_eq]));
const max = Math.max(...[...values.values()].filter((v) => v !== null));

const mix = (a, b, t) => [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t));
const colour = (v) => {
  const at = (v / max) * (RAMP.length - 1);
  const i = Math.min(Math.floor(at), RAMP.length - 2);
  return `rgb(${mix(RAMP[i], RAMP[i + 1], at - i)})`;
};
const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
const cells = Array.from({ length: 12 }, (_, m) =>
  years.map((y) => {
    const v = values.get(`${y}-${m + 1}`);
    return v == null ? "<i class=none></i>" : `<i style="background:${colour(v)}"></i>`;
  }).join(""),
).join("");
const icon = readFileSync(new URL("../public/icon-192.png", import.meta.url)).toString("base64");

const html = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@500;600&display=block">
<style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;padding:44px 56px 36px;display:flex;flex-direction:column;background:#16212A;color:#ECE7DC;font-family:"IBM Plex Sans"}
header{display:flex;align-items:center;gap:28px}
img{width:112px;height:112px;border-radius:20px}
h1{font-size:84px;line-height:1;font-weight:600;letter-spacing:-.02em}
h2{margin-top:12px;font-size:32px;line-height:1.2;font-weight:500;color:#C5CCCF}
.grid{flex:1;margin-top:32px;display:grid;grid-template-columns:repeat(${years.length},1fr);grid-template-rows:repeat(12,1fr);gap:4px}
i{border-radius:3px}.none{border:1px solid #3E505B}
.years{display:flex;justify-content:space-between;margin-top:10px;font:500 22px "IBM Plex Mono"}
footer{display:flex;justify-content:space-between;margin-top:14px;font-size:20px;font-weight:500;color:#A3AEB4}
</style>
<header><img src="data:image/png;base64,${icon}" alt=""><div><h1>Calendario de fuego</h1><h2>Focos de calor en la Argentina, mes a mes</h2></div></header>
<div class="grid">${cells}</div>
<div class="years"><span>${first}</span><span>Córdoba, focos por mes</span><span>${last}</span></div>
<footer><span>NASA FIRMS, MODIS y VIIRS · ${start} a ${end} · serie VIIRS-eq, con meses estimados</span><span>Faustino Maggioni Duffy</span></footer>`;

const browser = await chromium.launch({ proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: "networkidle" });
const fonts = await page.evaluate(async () => {
  await document.fonts.ready;
  return [...document.fonts].filter((f) => f.status === "loaded").length;
});
if (!fonts) throw new Error("IBM Plex did not load");
await page.screenshot({ path: new URL("../public/og-image.png", import.meta.url).pathname });
await browser.close();
