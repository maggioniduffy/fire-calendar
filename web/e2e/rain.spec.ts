import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, setPreference, test } from "./api";
import { syntheticRain } from "./rain";

/** SA8.5: rainfall in the inspector and the Dashboard, API mode, with SYNTHETIC rainfall mocked. */
test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

const cell = (page: Page, ym: string) => page.locator(`[data-ym="${ym}"]`);

async function open(page: Page, url = "/") {
  await page.goto(url);
  await expect(page.getByTestId("fig-count")).toBeVisible();
}

test("inspector: class in words, value and millimetres of the chosen month, from one request per area", async ({ page, api }) => {
  await open(page, "/?month=2016-10");
  const rain = syntheticRain();
  const mm = rain.mm[rain.mm.length - 2].toLocaleString("es", { maximumFractionDigits: 1 });
  await expect(page.getByTestId("fig-rain")).toHaveText(`${mm} mm`);
  await expect(page.getByTestId("fig-spi")).toHaveText("−1,50");
  await expect(page.getByTestId("fig-spi-class")).toHaveText("Mucha menos lluvia que lo habitual");
  await expect(page.getByTestId("rain-note")).toHaveCount(0);
  await expect(page.getByTestId("rain-source")).toBeHidden();
  await page.getByTestId("source-details").locator("summary").click();
  await expect(page.getByTestId("rain-source")).toContainText("SYNTHETIC rainfall fixture");
  await expect(page.getByTestId("rain-source")).toContainText("1991-2020");
  await expect(page.getByTestId("rain-source")).toContainText("synthetic, no real data");

  // A value beyond 2.5, an arid month, and the newest fire month without rainfall yet.
  await cell(page, "2016-09").click();
  await expect(page.getByTestId("fig-spi")).toHaveText("−2,70");
  await expect(page.getByTestId("rain-note")).toContainText("30 años de referencia");
  await cell(page, "2016-07").click();
  await expect(page.getByTestId("rain-note")).toContainText("inestable");
  await cell(page, "2016-12").click();
  await expect(page.getByTestId("fig-rain")).toHaveText("—");
  await expect(page.getByTestId("fig-spi")).toHaveText("—");
  await expect(page.getByTestId("fig-spi-class")).toHaveCount(0);
  await expect(page.getByTestId("rain-note")).toContainText("CHIRPS llega hasta 2016-11");

  // Neither the month nor the series asks again; the body is the area alone.
  await page.getByTestId("series-modis_eq").click();
  await expect(page.getByTestId("fig-count")).toBeVisible();
  expect(api.to("/rain").map((r) => r.body)).toEqual([{ preset: "cordoba" }]);
  await page.getByTestId("series-viirs_eq").click();
  await setPreference(page, "lang-en");
  await cell(page, "2016-10").click();
  await expect(page.getByTestId("fig-spi-class")).toHaveText("Much less rain than usual");
  await expect(page.getByTestId("fig-spi")).toHaveText("−1.50");
});

test("dashboard: rainfall under the hot spots, same months, own axis, linked to the chosen month", async ({ page, api }) => {
  await open(page, "/?month=2016-09");
  await page.getByRole("tab", { name: "Tablero" }).click();
  const chart = page.getByTestId("chart-rain");
  await expect(chart).toBeVisible();
  await expect(page.getByTestId("chart-rain-source")).toContainText("referencia 1991-2020");
  await expect(chart).toContainText("2016-09 ·");
  await expect(chart).toContainText("SPI-3 −2,70 (Mucha menos lluvia que lo habitual)");
  await expect(page.getByTestId("rain-until")).toContainText("2016-11");
  // Directly under the hot-spot chart, with the same width, and no rainfall drawn in that one.
  const monthly = (await page.getByTestId("chart-monthly").boundingBox())!;
  const box = (await chart.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(monthly.y + monthly.height);
  expect([box.x, box.width]).toEqual([monthly.x, monthly.width]);
  await expect(page.getByTestId("chart-monthly").locator(".d-rain")).toHaveCount(0);
  // The fire period only (rainfall starts earlier), without bars for months with no data.
  await expect(chart.locator("rect.d-rain[data-month]")).toHaveCount(143);
  await expect(chart.locator('rect.d-rain[data-month="2016-12"]')).toHaveCount(0);

  // A click on the chart chooses the month for the whole app.
  const bar = (await chart.locator('rect.d-rain[data-month="2010-01"]').boundingBox())!;
  await page.getByTestId("rain-svg").click({ position: { x: bar.x + bar.width / 2 - (await page.getByTestId("rain-svg").boundingBox())!.x, y: 60 } });
  await expect(page.getByTestId("rain-figures")).toHaveAttribute("data-month", "2010-01");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("chart-rain-csv").click()]);
  const lines = readFileSync((await download.path())!, "utf8").trim().split("\r\n");
  expect(lines[0]).toContain("month,rain_mm,spi3,spi3_unstable");
  expect(lines).toHaveLength(145);
  expect(lines.at(-1)).toBe("2016-12,,,");
  const [png] = await Promise.all([page.waitForEvent("download"), page.getByTestId("chart-rain-png").click()]);
  expect(png.suggestedFilename()).toBe("firecal-rain.png");
  expect(api.to("/rain")).toHaveLength(1);
});

test("a drawn or circle area asks by its shape, once, and going back does not ask again", async ({ page, api }) => {
  await open(page);
  await expect(page.getByTestId("rain-figures")).toBeVisible();
  await page.getByTestId("area-coords").click();
  const form = page.getByTestId("coords-form");
  await form.getByLabel("Latitud").fill("-31.42");
  await form.getByLabel("Longitud").fill("-64.18");
  await form.getByLabel("Radio (km)").fill("230");
  await form.getByRole("button", { name: "Aplicar" }).click();
  await expect.poll(() => api.to("/rain").length).toBe(2);
  expect(api.to("/rain")[1].body.area?.type).toBe("circle");
  await page.getByTestId("area-preset").click();
  await expect(page.getByTestId("rain-figures")).toBeVisible();
  expect(api.to("/rain")).toHaveLength(2);
});

test("loading, then error; the rest of the page keeps working", async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/rain", async (route) => {
    await gate;
    await route.fulfill({ status: 500, json: { detail: "boom" } });
  });
  await open(page);
  await expect(page.getByTestId("rain-status")).toHaveText("Cargando la lluvia…");
  release();
  await expect(page.getByTestId("rain-status")).toHaveText("No se pudo cargar la lluvia.");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("chart-rain-status")).toContainText("No se pudo cargar la lluvia.");
  await expect(page.getByTestId("chart-monthly")).toBeVisible();
});

test("an API without rainfall (503) shows neither row nor chart", async ({ page }) => {
  await page.route("**/api/rain", (route) => route.fulfill({ status: 503, json: { detail: "rain table not built" } }));
  await open(page);
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("chart-monthly")).toBeVisible();
  await expect(page.getByTestId("rain-figures")).toHaveCount(0);
  await expect(page.getByTestId("rain-status")).toHaveCount(0);
  await expect(page.getByTestId("chart-rain")).toHaveCount(0);
  await expect(page.getByTestId("chart-rain-status")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`rainfall views: no axe violations and no sideways scroll (${theme}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "/?month=2016-07");
      await setPreference(page, `theme-${theme}`);
      await page.getByTestId("source-details").locator("summary").click();
      await page.getByRole("tab", { name: "Tablero" }).click();
      await expect(page.getByTestId("chart-rain")).toBeVisible();
      await expect(page.getByTestId("rain-figures")).toBeVisible();
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(r.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }))).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
}
