import { expect, test, type Page } from "@playwright/test";
import { burnedFixture } from "./burned-fixture";

/** SA8.7 in static mode: `burned/{id}.json` behind the manifest's `burned` block (SYNTHETIC, served by route). */
test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

async function publish(page: Page) {
  const asked: string[] = [];
  await page.route("**/data/manifest.json", async (route) => {
    const manifest = await (await route.fetch()).json();
    await route.fulfill({ json: { ...manifest, burned: { available: true } } });
  });
  await page.route("**/data/burned/*.json", async (route) => {
    const id = /burned\/(.+)\.json/.exec(route.request().url())![1];
    asked.push(id);
    await route.fulfill({ json: burnedFixture({ start: "2011-01", end: "2014-10", km2: { "2014-10": id.startsWith("p-") ? 2000 : 7 } }) });
  });
  return asked;
}

test("reads the file of the chosen area once, and a later month has no data yet", async ({ page }) => {
  const asked = await publish(page);
  await page.goto("/?month=2014-10");
  await expect(page.getByTestId("fig-burned")).toHaveText("2.000 km²");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("burned-svg")).toBeVisible();
  expect(asked).toEqual(["p-cordoba"]);
  await page.getByTestId("area-department").selectOption("d-cordoba-norte");
  await expect(page.getByTestId("fig-burned")).toHaveText("7 km²");
  expect(asked).toEqual(["p-cordoba", "d-cordoba-norte"]);
  await page.getByTestId("month-next").click();
  await expect(page.getByTestId("burned-status")).toHaveText("Sin dato todavía: MCD64A1 llega hasta 2014-10.");
});

test("an export without the burned block says so and asks for no file", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await page.goto("/");
  await expect(page.getByTestId("burned-status")).toHaveText("El área quemada no está publicada en esta versión.");
  expect(requests.filter((p) => p.includes("/burned"))).toEqual([]);
});
