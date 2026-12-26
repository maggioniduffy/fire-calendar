import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setPreference } from "./api";

/**
 * SA8.6 (compare areas, province ranking) on the SYNTHETIC static fixtures. The fixtures hold one province, so
 * more are made up here by scaling its calendar.
 */
const DIR = join(import.meta.dirname, "fixtures/static");
const read = (path: string) => JSON.parse(readFileSync(join(DIR, path), "utf8"));

/** id, name, factor on the Córdoba fixture. `null` answers 500. */
const EXTRA: [string, string, number | null][] = [
  ["p-san-luis", "San Luis (SYNTHETIC)", 2],
  ["p-cero", "Cero (SYNTHETIC)", 0],
  ["p-falla", "Falla (SYNTHETIC)", null],
  ...Array.from({ length: 8 }, (_, i): [string, string, number] => [`p-mas-${i}`, `Más ${i} (SYNTHETIC)`, (i + 3) / 4]),
];

const scaled = (factor: number) => {
  const cal = read("calendar/p-cordoba/viirs_eq.json");
  const times = (row: Record<string, unknown>) => {
    for (const key of ["viirs_eq", "modis_eq"]) if (typeof row[key] === "number") row[key] = (row[key] as number) * factor;
  };
  cal.months.forEach(times);
  cal.years.forEach(times);
  return cal;
};

async function mock(page: Page) {
  const log = { calendars: [] as string[], running: 0, most: 0 };
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route("**/data/areas.json", (route) => {
    const file = read("areas.json");
    for (const [id, name] of EXTRA) file.areas.push({ ...file.areas[0], id, name, area_km2: 100000 });
    return route.fulfill({ json: file });
  });
  await page.route("**/data/calendar/*/viirs_eq.json", async (route) => {
    const id = route.request().url().split("/").at(-2)!;
    log.calendars.push(id);
    const extra = EXTRA.find((e) => e[0] === id);
    log.most = Math.max(log.most, ++log.running);
    await new Promise((r) => setTimeout(r, 30));
    log.running--;
    if (!extra) return route.fallback();
    if (extra[2] === null) return route.fulfill({ status: 500, body: "" });
    return route.fulfill({ json: scaled(extra[2]) });
  });
  return log;
}

async function open(page: Page, query = "") {
  await page.goto(`/${query}`);
  await expect(page.getByTestId("data-status")).toHaveAttribute("data-state", "ready");
}
const compareTab = (page: Page) => page.getByRole("tab", { name: "Comparar" }).click();
const rowIds = (page: Page) => page.locator('[data-testid="ranking-table"] tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute("data-id")));

async function addArea(page: Page, text: string) {
  await page.getByTestId("compare-search").fill(text);
  await page.getByTestId("compare-search").press("Enter");
}

test("the ranking loads only once its tab is open, at most 6 at a time, and names what failed", async ({ page }) => {
  const log = await mock(page);
  await open(page);
  expect(log.calendars).toEqual(["p-cordoba"]);
  await compareTab(page);
  await page.getByTestId("ranking").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("ranking-table")).toBeVisible();
  expect(log.most).toBeLessThanOrEqual(6);
  await expect(page.getByTestId("ranking-failed")).toContainText("Falla (SYNTHETIC)");

  const table = page.getByTestId("ranking-table");
  await expect(table.locator("tbody tr")).toHaveCount(12);
  // Default: per 1,000 km² descending; the failed province and the zero one are at the bottom of their kind.
  await expect(table.locator("th[aria-sort]")).toHaveAttribute("aria-sort", "descending");
  await expect(table.locator("th[aria-sort]")).toContainText("Por 1.000 km²");
  expect((await rowIds(page)).at(-1)).toBe("p-falla");
  await expect(table.locator('tr[data-id="p-falla"] td')).toHaveText(["—", "—", "—"]);
  // A median of zero gives a dash, not Infinity.
  await expect(table.locator('tr[data-id="p-cero"] td').nth(2)).toHaveText("—");
  await expect(table).not.toContainText("∞");

  // Keyboard sorting.
  await page.getByTestId("ranking-sort-name").press("Enter");
  expect((await rowIds(page))[0]).toBe("p-cero");
  await expect(table.locator("th[aria-sort]")).toHaveAttribute("aria-sort", "ascending");
  await page.getByTestId("ranking-sort-name").press("Enter");
  await expect(table.locator("th[aria-sort]")).toHaveAttribute("aria-sort", "descending");

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ranking-csv").click()]);
  expect(download.suggestedFilename()).toBe("firecal-ranking-2014-12-viirs_eq.csv");
  const csv = readFileSync(await download.path(), "utf8");
  expect(csv).toContain("p-cordoba,Córdoba (SYNTHETIC),2014-12,viirs_eq,45,");
  expect(csv).not.toContain("Infinity");
});

test("choosing a province in the ranking selects it and the page stays put", async ({ page }) => {
  await mock(page);
  await open(page);
  await compareTab(page);
  await page.getByTestId("ranking").scrollIntoViewIfNeeded();
  const table = page.getByTestId("ranking-table");
  await expect(table.locator("tr.is-current")).toHaveAttribute("data-id", "p-cordoba");
  const button = table.getByRole("button", { name: "San Luis (SYNTHETIC)" });
  await button.scrollIntoViewIfNeeded();
  const before = (await button.boundingBox())!.y;
  await button.press("Enter");
  await expect(table.locator("tr.is-current")).toHaveAttribute("data-id", "p-san-luis");
  await expect(page.getByTestId("area-province")).toHaveValue("p-san-luis");
  await expect(button).toHaveAttribute("aria-current", "true");
  expect(Math.abs((await button.boundingBox())!.y - before)).toBeLessThan(2);
});

test("year view: a partial year is summed but not compared, and says so", async ({ page }) => {
  await mock(page);
  await page.route("**/data/calendar/p-cordoba/viirs_eq.json", (route) => {
    const cal = scaled(1);
    const last = cal.years.at(-1);
    last.viirs_eq_n_months = 11;
    last.viirs_eq_complete = false;
    return route.fulfill({ json: cal });
  });
  await open(page);
  await compareTab(page);
  await page.getByTestId("ranking").scrollIntoViewIfNeeded();
  await page.getByTestId("ranking-year").click();
  await expect(page.getByTestId("ranking-partial")).toContainText("2014 tiene 11 de 12 meses");
  await expect(page.locator('[data-testid="ranking-table"] tr[data-id="p-cordoba"] td').nth(2)).toHaveText("—");
});

test("compare: keyboard search, URL, back button and unit", async ({ page }) => {
  await mock(page);
  await open(page);
  await compareTab(page);
  await page.getByTestId("compare").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("compare-trend")).toContainText("no prueba que no haya cambios");
  await expect(page.getByTestId("chart-compare-monthly")).toHaveCount(0);

  await addArea(page, "san lu");
  await expect(page).toHaveURL(/\?compare=p-san-luis&area=p-cordoba$/);
  await expect(page.getByTestId("chart-compare-monthly")).toBeVisible();
  // Accents ignored; arrows choose among the matches.
  await page.getByTestId("compare-search").fill("mas");
  await page.getByTestId("compare-search").press("ArrowDown");
  await expect(page.getByTestId("compare").getByRole("option", { selected: true })).toHaveText("Más 1 (SYNTHETIC)");
  await page.getByTestId("compare-search").press("Enter");
  await expect(page).toHaveURL(/compare=p-san-luis,p-mas-1&/);
  await expect(page.getByTestId("compare-search")).toBeDisabled();
  await expect(page.locator(".cmp-chips li")).toHaveCount(3);
  await expect(page.getByTestId("compare-panel-p-mas-1")).toContainText("Más 1 (SYNTHETIC)");

  await page.getByTestId("compare-unit-km2").click();
  await expect(page).toHaveURL(/unit=km2/);
  await expect(page.locator("#dash-compare-monthly-title")).toContainText("Por 1.000 km²");
  // 45 hot spots over 209,644.7 km².
  await expect(page.getByTestId("compare-month-readout")).toContainText("Córdoba (SYNTHETIC): 0,21");

  await page.goBack();
  await expect(page.getByTestId("compare-unit-count")).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page.locator(".cmp-chips li")).toHaveCount(2);
  await page.goBack();
  await expect(page.locator(".cmp-chips li")).toHaveCount(1);
  await expect(page.getByTestId("chart-compare-monthly")).toHaveCount(0);
  await page.goForward();
  await expect(page.locator(".cmp-chips li")).toHaveCount(2);
  await page.getByRole("button", { name: "Quitar San Luis (SYNTHETIC)" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("a comparison link opens on it, ignores invalid ids and offers CSV", async ({ page }) => {
  const log = await mock(page);
  await open(page, "?compare=nope,d-cordoba-sur&area=d-cordoba-norte&month=2013-05");
  await expect(page.getByRole("tab", { name: "Comparar" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("area-name")).toHaveText("Norte (SYNTHETIC)");
  await page.getByTestId("compare").scrollIntoViewIfNeeded();
  await expect(page.locator(".cmp-chips li")).toHaveCount(2);
  await expect(page.getByTestId("chart-compare-yearly")).toBeVisible();
  await expect(page.getByTestId("compare-month-readout")).toContainText("2013-05");
  await expect(page.getByTestId("compare-year-readout")).toContainText("2013");
  expect(log.calendars).not.toContain("nope");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("chart-compare-monthly-csv").click()]);
  const csv = readFileSync(await download.path(), "utf8");
  expect(csv).toContain("2013-05,d-cordoba-sur,Sur (SYNTHETIC) (Córdoba (SYNTHETIC)),viirs_eq,");
  // Changing the page's area keeps the link true.
  await page.getByTestId("area-department").selectOption("");
  await expect(page).toHaveURL(/area=p-cordoba/);
});

test("maps: one per area for the map's period, on one colour scale, with CSV", async ({ page }) => {
  await mock(page);
  await open(page, "?compare=d-cordoba-sur&area=d-cordoba-norte&month=2013-05");
  const map = (id: string) => page.getByTestId(`compare-map-${id}`);
  await expect(page.locator("#dash-compare-maps-title")).toHaveText("Mapas · 2013-05");
  await expect(map("d-cordoba-norte")).toContainText("Norte (SYNTHETIC)");
  await expect(map("d-cordoba-sur")).toContainText(/[\d.]+ focos/);
  // Side by side, and every cell inside its own map.
  const [a, b] = [(await map("d-cordoba-norte").boundingBox())!, (await map("d-cordoba-sur").boundingBox())!];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1);
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  const cells = Number(await map("d-cordoba-norte").getAttribute("data-cells")) + Number(await map("d-cordoba-sur").getAttribute("data-cells"));
  expect(cells).toBeGreaterThan(0);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("chart-compare-maps-csv").click()]);
  const rows = readFileSync(await download.path(), "utf8").trim().split(/\r?\n/);
  expect(rows).toHaveLength(cells + 1);
  expect(rows[1]).toMatch(/^2013-05,d-cordoba-/);
  // The totals follow the unit; the month follows the stepper.
  await page.getByTestId("compare-unit-km2").click();
  await expect(map("d-cordoba-sur")).toContainText("por 1.000 km²");
  await page.getByTestId("month-next").click();
  await expect(page.locator("#dash-compare-maps-title")).toHaveText("Mapas · 2013-06");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await map("d-cordoba-sur").boundingBox())!.y - (await map("d-cordoba-norte").boundingBox())!.y).toBeGreaterThan(200);
});

test("maps: the title names the period drawn while another loads, and a hidden tab asks for nothing", async ({ page }) => {
  await mock(page);
  const asked: string[] = [];
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/data\/cells\/[^/]+\/2013-06\.json/, async (route) => {
    asked.push(route.request().url());
    await held;
    await route.fallback();
  });
  await open(page, "?compare=d-cordoba-sur&area=d-cordoba-norte&month=2013-05");
  const title = page.locator("#dash-compare-maps-title");
  const card = page.getByTestId("chart-compare-maps");
  await expect(page.getByTestId("compare-maps-svg")).toBeVisible();
  await page.getByTestId("month-next").click();
  await expect(card).toHaveAttribute("aria-busy", "true");
  await expect(title).toHaveText("Mapas · 2013-05");
  release();
  await expect(title).toHaveText("Mapas · 2013-06");
  await expect(card).not.toHaveAttribute("aria-busy", "true");
  expect(asked.length).toBeGreaterThan(0);
  // From the Dashboard, a new month is not drawn on the hidden maps until the tab is back.
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(card).toBeHidden();
  await page.getByTestId("month-prev").click();
  await expect(page.getByTestId("month-current")).toHaveText("2013-05");
  await page.waitForTimeout(500);
  await expect(title).toHaveText("Mapas · 2013-06");
  await compareTab(page);
  await expect(title).toHaveText("Mapas · 2013-05");
});

test("the page itself never scrolls on a wide screen, in any tab", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mock(page);
  await open(page, "?compare=p-san-luis");
  await page.getByTestId("ranking").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("ranking-table")).toBeVisible();
  for (const name of ["Comparar", "Tablero", "Mapa"]) {
    await page.getByRole("tab", { name }).click();
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight), name).toBeLessThanOrEqual(0);
  }
});

test("an old URL is left as it was", async ({ page }) => {
  await mock(page);
  await open(page, "?month=2013-05");
  await compareTab(page);
  await page.getByTestId("ranking").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("ranking-table")).toBeVisible();
  expect(new URL(page.url()).search).toBe("?month=2013-05");
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test(`axe and no sideways scroll: ${theme} ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await mock(page);
      await open(page, "?compare=p-san-luis,d-cordoba-norte");
      await setPreference(page, `theme-${theme}`);
      await page.getByTestId("compare").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("chart-compare-yearly")).toBeVisible();
      await page.getByTestId("ranking").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("ranking-table")).toBeVisible();
      await page.getByTestId("compare-unit-km2").focus();
      expect(await page.evaluate(() => document.scrollingElement!.scrollWidth > window.innerWidth)).toBe(false);
      const sideways = await page.locator("#panel-compare").evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(sideways).toBe(false);
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(r.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }))).toEqual([]);
    });
  }
}
