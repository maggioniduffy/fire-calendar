import { expect, test } from "./api";

/** SA8.6 against the API (mocked): the backend has no provinces or departments, and the cards say so. */
test.beforeEach(async ({ page }) => {
  await page.route(/basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

test("API mode: compare and ranking say they are not available, with no extra request", async ({ page, api }) => {
  await page.goto("/?compare=p-san-luis");
  await expect(page.getByTestId("compare-unavailable")).toContainText("versión publicada");
  await page.getByTestId("ranking").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("ranking-unavailable")).toContainText("La aplicación local (API) no los ofrece");
  await expect(page.getByTestId("compare-trend")).toContainText("tendencia");
  await expect(page.getByTestId("chart-anomaly")).toBeVisible();
  expect(api.requests.filter((r) => r.path === "/calendar")).toHaveLength(1);
});
