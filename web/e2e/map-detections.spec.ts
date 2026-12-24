import { expect, setPreference, test } from "./api";

/** Raw detections are unavailable per request: a period without them keeps cells and another one shows points. */
test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto("/");
});

for (const [status, es, en] of [
  [404, "Sin detecciones individuales para este período; se muestran celdas", "No individual detections for this period; showing cells"],
  [500, "No se pudieron cargar las detecciones individuales; se muestran celdas", "Could not load individual detections; showing cells"],
] as const) {
  test(`detections ${status} for one month keeps cells with a note; another month shows points`, async ({ page }) => {
    const asked: string[] = [];
    await page.route("**/api/detections", (route) => {
      const { month } = route.request().postDataJSON() as { month: string };
      asked.push(month);
      if (month === "2016-12") return route.fulfill({ status, json: { detail: "SYNTHETIC" } });
      return route.fulfill({
        json: {
          meta: {}, month, bbox: null, total: 1, truncated: false, max_points: 5000, note: "synthetic",
          points: [{ lat: -31.42, lon: -64.18, frp: 1, sensor: "VIIRS", acq_date: `${month}-01`, daynight: "D" }],
        },
      });
    });
    const map = page.getByTestId("map");
    await expect(map).toHaveAttribute("data-cell-count", /\d+/);
    const bounds = await map.boundingBox();
    if (!bounds) throw new Error("Map is not laid out");
    for (let i = 0; i < 4 && !asked.length; i++) {
      await page.mouse.dblclick(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { delay: 60 });
      await expect.poll(() => asked.length, { timeout: 3000 }).toBeGreaterThan(0).catch(() => undefined);
    }
    const note = page.getByTestId("map-detections-note");
    await expect(note).toHaveText(es);
    await expect(map).toHaveAttribute("data-mode", "cells");
    // The failed request is not repeated on its own.
    const count = asked.length;
    await page.waitForTimeout(1000);
    expect(asked.length).toBe(count);

    await page.locator('[data-ym="2016-11"]').click();
    await expect(map).toHaveAttribute("data-mode", "detections");
    await expect(map).toHaveAttribute("data-detection-count", "1");
    await expect(note).toHaveCount(0);

    await page.locator('[data-ym="2016-12"]').click();
    await expect(note).toHaveText(es);
    await setPreference(page, "lang-en");
    await expect(note).toHaveText(en);
  });
}
