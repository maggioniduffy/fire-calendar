import AxeBuilder from "@axe-core/playwright";
import { expect, setPreference, test } from "./api";

/** SA8.8 with the API: the card is drawn from the data on screen in this mode too. */
test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto("/");
});

test("card: 1200 x 630 PNG with a named preview, downloadable; no share button without navigator.share", async ({ page }) => {
  await page.evaluate(() => Object.defineProperty(navigator, "share", { value: undefined, configurable: true }));
  await page.getByTestId("card-open").click();
  const dialog = page.getByRole("dialog", { name: "Tarjeta para compartir" });
  await expect(dialog).toBeVisible();
  const preview = dialog.getByRole("img", { name: /Tarjeta de Córdoba/ });
  await expect(preview).toBeVisible();
  expect(await preview.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1200, 630]);
  await expect(page.getByTestId("card-share")).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("card-download").click()]);
  expect(download.suggestedFilename()).toMatch(/^firecal_card_cordoba_\d{4}-\d{2}\.png$/);
  await page.getByTestId("card-close").click();
  await expect(page.locator("dialog")).toHaveCount(0);
});

test("card: shares the PNG where navigator.share accepts files", async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { shared: string[] };
    w.shared = [];
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", {
      value: async ({ files }: ShareData) => void w.shared.push(...files!.map((f) => `${f.name} ${f.type}`)),
      configurable: true,
    });
  });
  await page.getByTestId("card-open").click();
  await page.getByTestId("card-share").click();
  expect(await page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual([expect.stringMatching(/\.png image\/png$/)]);
});

for (const theme of ["light", "dark"] as const) {
  test(`card dialog: axe, 44 px targets and no sideways scroll at 390 px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setPreference(page, `theme-${theme}`);
    await page.getByTestId("card-open").click();
    await expect(page.getByTestId("card-preview")).toBeVisible();
    for (const id of ["card-download", "card-close"]) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.getByTestId("card-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
}
