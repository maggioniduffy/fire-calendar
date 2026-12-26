import { expect, test } from "./api";

test("explanations are hidden until their button is pressed", async ({ page }) => {
  await page.goto("/?month=2005-09");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("monthly-svg")).toBeVisible();
  // The figures' source and period stay in view.
  await expect(page.getByTestId("dashboard-source-short")).toBeVisible();
  for (const [button, note] of [
    ["chart-monthly-notes", "dash-band-note"],
    ["dashboard-notes", "dashboard-source"],
    ["calendar-notes", "calendar-finding"],
    ["compare-notes", "compare-trend"],
  ]) {
    if (button === "compare-notes") await page.getByRole("tab", { name: "Comparar" }).click();
    const b = page.getByTestId(button);
    await expect(page.getByTestId(note)).toBeHidden();
    await expect(b).toHaveAttribute("aria-expanded", "false");
    await b.click();
    await expect(b).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId(note)).toBeVisible();
    await b.press("Enter");
    await expect(page.getByTestId(note)).toBeHidden();
  }
  // The buttons never make a panel scroll sideways.
  for (const sel of ["#panel-compare", "#panel-dashboard", ".cal-side", ".inspector", ".left"]) {
    if (sel === "#panel-dashboard") await page.getByRole("tab", { name: "Tablero" }).click();
    expect(await page.locator(sel).evaluate((e) => e.scrollWidth - e.clientWidth), sel).toBeLessThanOrEqual(0);
  }
  const size = (await page.getByTestId("chart-monthly-notes").boundingBox())!;
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
});
