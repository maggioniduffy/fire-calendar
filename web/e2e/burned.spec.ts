import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, setPreference, test } from "./api";
import { burnedFixture, type BurnedFixtureOptions } from "./burned-fixture";

/** SA8.7: burned area in the inspector and the Dashboard (API mode, SYNTHETIC payload). */
test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

const serve = (page: Page, options: BurnedFixtureOptions) =>
  page.route("**/api/burned", (r) => r.fulfill({ json: burnedFixture(options) }));

const DATA: BurnedFixtureOptions = { end: "2016-10", unmapped: { "2016-08": 0.23, "2016-07": 0.8 }, km2: { "2016-09": 0 } };
const row = (page: Page) => page.getByTestId("burned-row");

test("inspector: month, median, zero, partial, no value and a month without data yet; one request per area", async ({ page, api }) => {
  await page.goto("/?month=2016-08");
  await expect(page.getByTestId("fig-burned")).not.toHaveText("—");
  await expect(row(page)).toContainText("Área quemada");
  await expect(page.getByTestId("fig-burned-median")).toContainText("· mediana ");
  await expect(page.getByTestId("burned-source")).toContainText("MCD64A1 v6.1 · 2005-01 a 2016-12");
  await expect(page.getByTestId("burned-caveat")).toContainText("no es una evidencia independiente");
  expect(api.to("/burned")).toHaveLength(1);
  // Changing the month or the series asks for nothing new.
  await page.getByTestId("month-next").click();
  await expect(page.getByTestId("month-current")).toHaveText("2016-09");
  await page.getByTestId("series-reported").click();
  await expect(page.getByTestId("fig-burned")).not.toHaveText("—");
  expect(api.to("/burned")).toHaveLength(1);
});

test("inspector: states of a month", async ({ page }) => {
  await serve(page, DATA);
  for (const [month, value, status] of [
    ["2016-09", "0 km²", null],
    ["2016-08", /km²/, "Parcial: 23"],
    ["2016-07", "—", "Sin valor: 80"],
    ["2016-11", "—", "Sin dato todavía: MCD64A1 llega hasta 2016-10."],
  ] as const) {
    await page.goto(`/?month=${month}`);
    await expect(page.getByTestId("fig-burned")).toHaveText(value);
    if (status) await expect(page.getByTestId("burned-status")).toContainText(status);
    else await expect(page.getByTestId("burned-status")).toHaveCount(0);
  }
});

test("loading, then error and not published, in both views and without alert roles", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let status = 500;
  await page.route("**/api/burned", async (r) => {
    await held;
    await r.fulfill({ status, json: { detail: "x" } });
  });
  await page.goto("/");
  await expect(page.getByTestId("burned-status")).toHaveText("Cargando el área quemada…");
  release();
  await expect(page.getByTestId("burned-status")).toHaveText("No se pudo cargar el área quemada.");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("burned-chart-status")).toHaveText("No se pudo cargar el área quemada.");
  await expect(page.getByRole("alert")).toHaveCount(0);
  status = 503;
  await page.reload();
  await expect(page.getByTestId("burned-status")).toHaveText("El área quemada no está publicada en esta versión.");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("burned-chart-status")).toHaveText("El área quemada no está publicada en esta versión.");
  // The hot-spot charts are untouched.
  await expect(page.getByTestId("chart-monthly")).toBeVisible();
});

test("a drawn or coordinate area is sent as given", async ({ page, api }) => {
  await page.goto("/");
  await expect(page.getByTestId("fig-burned")).toContainText("km²");
  expect(api.to("/burned")[0].body).toEqual({ preset: "cordoba" });
});

test("dashboard: own chart after the hot spots, linked month, readout, CSV and PNG", async ({ page }) => {
  await serve(page, DATA);
  await page.goto("/?month=2016-08");
  await page.getByRole("tab", { name: "Tablero" }).click();
  const chart = page.getByTestId("chart-burned");
  await expect(chart.locator("h3")).toHaveText("Área quemada por mes (km²)");
  await expect(chart).toContainText("Más del 10 % sin mapear");
  await expect(chart).toContainText("2016-08");
  await expect(chart).toContainText("parcial: 23");
  await expect(page.getByTestId("burned-note")).toContainText("no se suman");
  // Under the hot-spot charts, never inside one of them.
  const bottom = (await page.getByTestId("chart-monthly").boundingBox())!;
  expect((await chart.boundingBox())!.y).toBeGreaterThan(bottom.y + bottom.height);
  await expect(page.getByTestId("chart-monthly").locator(".d-burned-gap")).toHaveCount(0);

  // Hovering a month of the hot spots highlights it here; clicking here selects it everywhere.
  const svg = page.getByTestId("burned-svg");
  await svg.scrollIntoViewIfNeeded();
  await svg.locator('rect.d-bar[data-month="2010-08"]').hover({ force: true });
  await expect(chart.locator(".dash-readout")).toContainText("2010-08");
  await svg.locator('rect.d-bar[data-month="2010-08"]').click({ force: true });
  await expect(page.getByTestId("month-current")).toHaveText("2010-08");
  await expect(page.getByTestId("chart-monthly").locator(".dash-readout")).toContainText("2010-08");

  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("chart-burned-csv").click()]);
  const lines = readFileSync((await csv.path())!, "utf8").trim().split("\r\n");
  expect(lines[0]).toContain("month,burned_km2,unmapped_share,flag");
  expect(lines).toContain("2016-07,,0.8,no_value");
  expect(lines).toContain("2016-09,0,0,");
  expect(lines).toContain("2016-11,,,not_yet");
  const [png] = await Promise.all([page.waitForEvent("download"), page.getByTestId("chart-burned-png").click()]);
  expect(png.suggestedFilename()).toBe("firecal-burned.png");
});

for (const [theme, width] of [
  ["light", 1440],
  ["dark", 1440],
  ["light", 390],
  ["dark", 390],
] as const) {
  test(`axe and no sideways scroll (${theme}, ${width}px), ES and EN`, async ({ page }) => {
    await serve(page, DATA);
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/?month=2016-08");
    await setPreference(page, `theme-${theme}`);
    await expect(page.getByTestId("fig-burned")).toContainText("km²");
    for (const lang of ["es", "en"] as const) {
      await setPreference(page, `lang-${lang}`);
      await expect(row(page)).toContainText(lang === "es" ? "Área quemada" : "Burned area");
      await page.getByRole("tab", { name: lang === "es" ? "Tablero" : "Dashboard" }).click();
      await expect(page.getByTestId("burned-svg")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(r.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }))).toEqual([]);
      await page.getByRole("tab", { name: lang === "es" ? "Mapa" : "Map" }).click();
    }
  });
}
