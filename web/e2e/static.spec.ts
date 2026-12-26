import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { setPreference } from "./api";
import { syntheticRain } from "./rain";

/**
 * SA7.2 static mode: the app built with VITE_DATA_URL=/data reads the SYNTHETIC export tree
 * (e2e/fixtures/static, linked at /data by playwright.config.ts). No API, no backend.
 */
const PROVINCE = "p-cordoba";
const NORTE = "d-cordoba-norte";

test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

async function open(page: Page) {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await page.goto("/");
  await expect(page.getByTestId("data-status")).toHaveAttribute("data-state", "ready");
  return requests;
}

const cells = (page: Page) => page.getByTestId("data-cells");

test("default area is the manifest's province, read from /data and never from /api", async ({ page }) => {
  const requests = await open(page);
  await expect(page.getByTestId("area-name")).toHaveText("Córdoba (SYNTHETIC)");
  await expect(page.getByTestId("area-province")).toHaveValue(PROVINCE);
  await expect(page.getByTestId("area-department")).toHaveValue("");
  await expect(cells(page)).toContainText("2.000 celdas");
  expect(requests).toContain(`/data/calendar/${PROVINCE}/viirs_eq.json`);
  expect(requests.filter((p) => p.startsWith("/api/"))).toEqual([]);
  // Custom areas are replaced by a note; boundary attribution comes from the manifest.
  await expect(page.getByTestId("custom-area-note")).toBeHidden();
  await page.getByTestId("area-notes").click();
  await expect(page.getByTestId("custom-area-note")).toBeVisible();
  await expect(page.getByTestId("area-coords")).toHaveCount(0);
  await expect(page.getByTestId("area-draw")).toHaveCount(0);
  await expect(page.getByTestId("boundaries-attribution")).toContainText("SYNTHETIC fixture");
  await expect(page.getByTestId("download-detections")).toHaveCount(0);
});

test("the department select changes the calendar and goes back to the whole province", async ({ page }) => {
  const requests = await open(page);
  await page.getByTestId("area-department").selectOption(NORTE);
  await expect(page.getByTestId("area-name")).toHaveText("Norte (SYNTHETIC)");
  await expect(cells(page)).toContainText("1.000 celdas");
  expect(requests).toContain(`/data/calendar/${NORTE}/viirs_eq.json`);
  await page.getByTestId("area-department").selectOption("");
  await expect(page.getByTestId("area-name")).toHaveText("Córdoba (SYNTHETIC)");
  await expect(cells(page)).toContainText("2.000 celdas");
});

test("my location picks the province that contains the point; outside keeps the area", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await open(page);
  await page.getByTestId("area-department").selectOption(NORTE);
  await expect(cells(page)).toContainText("1.000 celdas");

  await context.setGeolocation({ latitude: -31.4, longitude: -64.2 });
  await page.getByTestId("area-location").click();
  await expect(page.getByTestId("area-province")).toHaveValue(PROVINCE);
  await expect(page.getByTestId("area-department")).toHaveValue("");
  await expect(cells(page)).toContainText("2.000 celdas");

  // The app accepts a cached position for a minute: reload so the new one is read.
  await context.setGeolocation({ latitude: 48.85, longitude: 2.35 });
  await page.reload();
  await expect(page.getByTestId("data-status")).toHaveAttribute("data-state", "ready");
  await page.getByTestId("area-department").selectOption(NORTE);
  await page.getByTestId("area-location").click();
  await expect(page.getByTestId("geo-message")).toBeVisible();
  await expect(page.getByTestId("area-department")).toHaveValue(NORTE);
});

test("the calendar CSV comes from export/{id}/{scale}.csv", async ({ page }) => {
  const requests = await open(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-calendar").click()]);
  expect(download.suggestedFilename()).toBe(`firecal_calendar_${PROVINCE}_viirs_eq.csv`);
  expect(requests).toContain(`/data/export/${PROVINCE}/viirs_eq.csv`);
  await expect(page.getByTestId("download-static-note")).toBeVisible();
});

test("axe: no WCAG 2 A/AA violations in static mode", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("calendar-grid")).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }))).toEqual([]);
});

test("static mode: provisional month shows marker, tooltip, legend and inspector badge; a standard month does not", async ({ page }) => {
  await open(page);
  const cell = (ym: string) => page.locator(`[data-ym="${ym}"]`);
  await expect(cell("2014-12")).toHaveAttribute("data-provisional", "true");
  await expect(cell("2012-06")).toHaveAttribute("data-provisional", "false");
  await expect(page.getByTestId("legend-provisional")).toContainText("Provisorio");
  await cell("2014-12").focus();
  await expect(page.getByTestId("tip-provisional")).toContainText("Provisorio (NRT, tiempo casi real): puede cambiar cuando llegue el procesamiento estándar");
  await expect(page.getByTestId("tip-source-level")).toHaveText("tiempo casi real (NRT)");
  await cell("2014-12").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("provisional-badge")).toHaveText("Provisorio");
  await page.mouse.move(0, 0);
  await cell("2012-06").click();
  await expect(page.getByTestId("provisional-badge")).toHaveCount(0);
  await cell("2012-06").hover();
  await expect(page.getByTestId("tip-provisional")).toHaveCount(0);

  await setPreference(page, "lang-en");
  await expect(page.getByTestId("legend-provisional")).toContainText("Provisional");
  await cell("2014-12").focus();
  await expect(page.getByTestId("tip-provisional")).toContainText("Provisional (NRT, near real time): may change when standard processing arrives");
  await cell("2014-12").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("provisional-badge")).toHaveText("Provisional");

  // MODIS-eq: drift line in the tooltip and a legend note.
  await page.getByTestId("series-modis_eq").click();
  await expect(page.getByTestId("legend-drift")).toContainText("MODIS observed during orbit drift (unverified cause)");
  await cell("2014-05").hover();
  await expect(page.getByTestId("tip-drift")).toHaveText("MODIS observed during orbit drift (unverified cause)");
});

test("left panel (selects and note) has no horizontal crop at the minimum width, both languages and themes", async ({ page }) => {
  await open(page);
  await page.getByTestId("panel-resizer").focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight"); // closed, then the minimum width
  const noOverflow = () =>
    page.getByTestId("left-panel").evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inner = [...el.querySelectorAll("*")].every((c) => c.getBoundingClientRect().right <= box.right + 0.5);
      return el.scrollWidth <= el.clientWidth && inner;
    });
  expect(await noOverflow()).toBe(true);
  for (const id of ["lang-en", "theme-light", "theme-dark"] as const) {
    await setPreference(page, id);
    expect(await noOverflow()).toBe(true);
  }
  await expect(page.getByTestId("area-province")).toBeVisible();
});

test("U4: the area selects are 44 px controls", async ({ page }) => {
  await open(page);
  for (const id of ["area-province", "area-department"]) {
    const select = page.getByTestId(id);
    expect((await select.boundingBox())!.height).toBe(44);
    await expect(select).toHaveCSS("appearance", "none");
    await expect(select).toHaveCSS("border-radius", "8px");
  }
});

/** The committed fixtures publish no detections, so these tests declare and serve them by route (SYNTHETIC points). */
async function publishDetections(page: Page, delayMs = 0) {
  await page.route("**/data/manifest.json", async (route) => {
    const manifest = await (await route.fetch()).json();
    await route.fulfill({ json: { ...manifest, detections: { ...manifest.detections, available: true } } });
  });
  await page.route("**/data/detections/**", async (route) => {
    const [, month, file] = /detections\/([^/]+)\/(.+)\.json/.exec(route.request().url())!;
    if (month === "2014-11") return route.fulfill({ status: 404, body: "" });
    if (file === "index") return route.fulfill({ json: { month, tile_deg: 5, tiles: { "-35_-65": 2 } } });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    await route.fulfill({
      json: [
        [-31.45, -64.45, `${month}-03`, "1705", "viirs", 4.5, "D", "nominal"],
        [-20.0, -64.45, `${month}-03`, "1705", "viirs", 4.5, "D", "nominal"],
      ],
    });
  });
}

test("hot-spot CSV is built from the tiles, clipped to the outline, with the missing months named", async ({ page }) => {
  await publishDetections(page);
  await page.goto("/?range=2014-10..2014-12");
  await expect(page.getByTestId("data-status")).toHaveAttribute("data-state", "ready");
  await expect(page.getByTestId("download-static-note")).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-detections").click()]);
  expect(download.suggestedFilename()).toBe(`firecal_detections_${PROVINCE}_2014-10_2014-12.csv`);
  const lines = readFileSync((await download.path())!, "utf8").trim().split("\n");
  expect(lines[0]).toContain("record_type,acq_datetime,acq_date,sensor");
  expect(lines.filter((l) => l.startsWith("detection,")).length).toBe(2);
  expect(lines.filter((l) => l.startsWith("month_without_raw_detections,,2014-11,")).length).toBe(1);
  expect(lines.join()).not.toContain(",-20,");
  await expect(page.getByTestId("hotspots-summary")).toContainText("Detecciones crudas en el archivo: 2");
  await expect(page.getByTestId("hotspots-missing")).toContainText("2014-11");
});

test("hot-spot CSV: progress, then cancel stops it with no file", async ({ page }) => {
  await publishDetections(page, 3000);
  await open(page);
  let downloaded = false;
  page.on("download", () => (downloaded = true));
  const aborted: string[] = [];
  page.on("requestfailed", (r) => aborted.push(r.url()));
  await page.getByTestId("download-detections").click();
  await expect(page.getByTestId("download-progress")).toContainText("1 de 2 archivos");
  await page.getByTestId("download-cancel").click();
  await expect(page.getByTestId("hotspots-cancelled")).toHaveText("Descarga cancelada.");
  await expect.poll(() => aborted.filter((u) => u.includes("/detections/")).length).toBe(1);
  await expect(page.getByTestId("download-detections")).toBeEnabled();
  expect(downloaded).toBe(false);
});

test("hot-spot CSV: more than 36 months asks for a shorter period; phone width and axe hold", async ({ page }) => {
  await publishDetections(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?range=2011-01..2014-12");
  await expect(page.getByTestId("data-status")).toHaveAttribute("data-state", "ready");
  await page.getByTestId("download-detections").click();
  await expect(page.getByTestId("hotspots-too-many")).toContainText("hasta 36 meses");
  await setPreference(page, "lang-en");
  await expect(page.getByTestId("hotspots-too-many")).toContainText("up to 36 months");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
});

test("card in static mode names the province and flags the provisional month", async ({ page }) => {
  await open(page);
  await page.getByTestId("area-department").selectOption(NORTE);
  await expect(page.getByTestId("area-name")).toHaveText("Norte (SYNTHETIC)");
  await page.getByTestId("card-open").click();
  const preview = page.getByTestId("card-preview");
  await expect(preview).toHaveAttribute("alt", /Norte \(SYNTHETIC\), Córdoba \(SYNTHETIC\)/);
  await expect(preview).toHaveAttribute("alt", /provisorio/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("card-download").click()]);
  expect(download.suggestedFilename()).toBe(`firecal_card_${NORTE}_2014-12.png`);
});

/** The committed export has no `rain` block (an old export); these tests declare it and serve it by route. */
async function publishRain(page: Page) {
  await page.route("**/data/manifest.json", async (route) => {
    const manifest = await (await route.fetch()).json();
    await route.fulfill({ json: { ...manifest, rain: { available: true, period: { start: "2004-10", end: "2014-11" } } } });
  });
  await page.route("**/data/rain/*.json", (route) =>
    route.fulfill({ json: syntheticRain("2014-11", route.request().url().includes(NORTE) ? 2 : 1) }),
  );
}

test("static mode: an export without rainfall shows none and asks for no rain file", async ({ page }) => {
  const requests = await open(page);
  await expect(page.getByTestId("fig-count")).toBeVisible();
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("chart-monthly")).toBeVisible();
  await expect(page.getByTestId("chart-rain")).toHaveCount(0);
  await expect(page.getByTestId("rain-figures")).toHaveCount(0);
  expect(requests.filter((p) => p.includes("/rain"))).toEqual([]);
});

test("static mode: rain/{id}.json is read once per area and follows the area", async ({ page }) => {
  await publishRain(page);
  const requests = await open(page);
  const rain = () => requests.filter((p) => p.startsWith("/data/rain/"));
  await expect(page.getByTestId("fig-spi")).toHaveText("—"); // 2014-12, later than the rainfall
  await expect(page.getByTestId("rain-note")).toContainText("2014-11");
  await page.locator('[data-ym="2014-11"]').click();
  const first = await page.getByTestId("fig-rain").innerText();
  await page.getByTestId("area-department").selectOption(NORTE);
  await expect(page.getByTestId("area-name")).toHaveText("Norte (SYNTHETIC)");
  await expect(page.getByTestId("fig-rain")).not.toHaveText(first);
  await page.getByTestId("area-department").selectOption("");
  await expect(page.getByTestId("fig-rain")).toHaveText(first);
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("chart-rain")).toBeVisible();
  expect(rain()).toEqual([`/data/rain/${PROVINCE}.json`, `/data/rain/${NORTE}.json`]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const theme of ["light", "dark"] as const) {
    await setPreference(page, `theme-${theme}`);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(r.violations.map((v) => v.id)).toEqual([]);
  }
});

test("a shared link has a title, a description and a 1200 x 630 image that is published", async ({ page }) => {
  await open(page);
  const meta = (name: string) => page.locator(`meta[property="${name}"]`).getAttribute("content");
  expect(await meta("og:title")).toContain("Calendario de fuego");
  expect(await meta("og:description")).toContain("no es un sistema de alerta");
  const image = new URL((await meta("og:image"))!);
  expect(image.protocol).toBe("https:");
  const res = await page.request.get(image.pathname);
  expect(res.headers()["content-type"]).toBe("image/png");
  const png = await res.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(await meta("og:image:width")), Number(await meta("og:image:height"))]);
  // Chat apps drop large previews.
  expect(png.length).toBeLessThan(300_000);
});
