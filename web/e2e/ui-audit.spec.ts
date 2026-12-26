import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, setPreference, test } from "./api";

/** SA4.16–SA4.18: one test per UI audit finding (plan/04-web-app.md). SYNTHETIC fixtures. */

// Offline basemap stub: one source with an attribution, so the attribution control has something to show.
const STYLE = {
  version: 8,
  sources: {
    stub: {
      type: "geojson",
      data: { type: "Point", coordinates: [0, 0] },
      attribution: "© OpenStreetMap contributors, © CARTO",
    },
  },
  layers: [{ id: "stub", type: "circle", source: "stub" }],
};

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(/basemaps\.cartocdn\.com/, (r) =>
    r.request().url().endsWith("style.json") ? r.fulfill({ json: STYLE }) : r.abort(),
  );
});

async function open(page: Page, path = "/") {
  await page.goto(path);
  await expect(page.getByTestId("calendar-grid")).toBeVisible();
  await expect(page.getByTestId("fig-count").or(page.getByTestId("fig-modis"))).toBeAttached();
}

type Box = { x: number; y: number; width: number; height: number };
const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && a.x + a.width > b.x + 0.5 && a.y < b.y + b.height - 0.5 && a.y + a.height > b.y + 0.5;
const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;

const SIZES = [
  { width: 1440, height: 800 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("U1: the gear sits in the head row, right of the tabs, and overlaps nothing", async ({ page }) => {
      await open(page);
      const gear = await box(page, "settings-button");
      const tab = (await page.getByRole("tab", { name: "Mapa" }).boundingBox())!;
      expect(Math.abs(gear.y + gear.height / 2 - (tab.y + tab.height / 2)), "same row as the tabs").toBeLessThan(2);
      const center = await box(page, "center");
      expect(center.x + center.width - (gear.x + gear.width), "far right of the card").toBeLessThanOrEqual(17);
      expect(gear.width).toBe(44);
      expect(gear.height).toBe(44);
      const hits = await page.getByTestId("settings-button").evaluate((el) => {
        const g = el.getBoundingClientRect();
        return [...document.querySelectorAll("body *")]
          .filter((n) => !n.contains(el) && !el.contains(n) && !n.closest(".hover-header-shell"))
          .filter((n) => n.matches("button, input, select, canvas, [role=gridcell]") || [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()))
          .filter((n) => getComputedStyle(n).visibility !== "hidden")
          .filter((n) => {
            const r = n.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.left < g.right - 0.5 && r.right > g.left + 0.5 && r.top < g.bottom - 0.5 && r.bottom > g.top + 0.5;
          })
          .map((n) => `${n.tagName} ${n.getAttribute("class") ?? ""} ${n.textContent?.slice(0, 30)}`);
      });
      expect(hits).toEqual([]);
      // No gutter left for the old floating gear.
      expect(await page.getByTestId("calendar-strip").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("16px");
    });

    test("U3: one stepper on both tabs, disabled at the ends, and it returns the map to one month", async ({ page }) => {
      await open(page, "/?month=2005-01");
      await expect(page.getByTestId("month-stepper")).toHaveCount(1);
      await expect(page.getByTestId("month-current")).toHaveText("2005-01");
      await expect(page.getByRole("group", { name: "Mes elegido" })).toContainText("enero de 2005");
      await expect(page.getByTestId("month-prev")).toBeDisabled();
      await page.getByTestId("month-next").click();
      await expect(page.getByTestId("month-current")).toHaveText("2005-02");
      await expect(page.getByTestId("map-month")).toHaveText("2005-02");
      await page.getByRole("tab", { name: "Tablero" }).click();
      await expect(page.getByTestId("month-stepper")).toBeVisible();
      await page.getByTestId("month-prev").click();
      await expect(page.getByTestId("month-current")).toHaveText("2005-01");

      await open(page, "/?range=2016-10..2016-12");
      await expect(page.getByTestId("month-current")).toHaveText("2016-12");
      await expect(page.getByTestId("month-next")).toBeDisabled();
      await expect(page.getByTestId("map-month")).toContainText("2016-10 – 2016-12");
      await page.getByTestId("month-prev").click();
      await expect(page.getByTestId("map-month")).toHaveText("2016-11");
    });

    test("U7: overlay, legend and attribution cover neither the area nor each other", async ({ page }) => {
      await open(page);
      const attribution = page.locator(".maplibregl-ctrl-attrib");
      await expect(attribution).toContainText("OpenStreetMap");
      await expect(page.getByTestId("map")).toHaveAttribute("data-cell-count", /\d+/);
      await expect(async () => {
        const map = await box(page, "map");
        const [w, s, e, n] = [-65.8, -35.0, -61.7, -29.5];
        const pts = await page.evaluate(
          (c) => c.map(([lon, lat]) => window.__firecal!.project(lon, lat)!),
          [[w, n], [e, s]] as [number, number][],
        );
        const area = { x: map.x + pts[0][0], y: map.y + pts[0][1], width: pts[1][0] - pts[0][0], height: pts[1][1] - pts[0][1] };
        // The area is wholly inside the canvas.
        expect(area.x).toBeGreaterThanOrEqual(map.x);
        expect(area.y).toBeGreaterThanOrEqual(map.y);
        expect(area.x + area.width).toBeLessThanOrEqual(map.x + map.width);
        expect(area.y + area.height).toBeLessThanOrEqual(map.y + map.height);
        const parts = {
          overlay: await box(page, "map-overlay"),
          legend: await box(page, "map-legend"),
          attribution: (await attribution.boundingBox())!,
        };
        for (const [name, b] of Object.entries(parts)) expect(intersects(b, area), `${name} over the area ${JSON.stringify({ b, area })}`).toBe(false);
        expect(intersects(parts.overlay, parts.legend), "overlay/legend").toBe(false);
        expect(intersects(parts.overlay, parts.attribution), "overlay/attribution").toBe(false);
        expect(intersects(parts.legend, parts.attribution), "legend/attribution").toBe(false);
        expect(parts.attribution.x).toBeGreaterThanOrEqual(map.x - 0.5);
        expect(parts.attribution.y + parts.attribution.height).toBeLessThanOrEqual(map.y + map.height + 0.5);
      }).toPass({ timeout: 8000 });
    });

    test("U8: figure first at 28 px, short source visible with the disclosure closed", async ({ page }) => {
      await open(page, "/?month=2005-09");
      const short = page.getByTestId("fig-source-short");
      await expect(short).toBeVisible();
      await expect(short).toHaveText("NASA FIRMS, MODIS y VIIRS · 2005-01 a 2016-12");
      const details = page.getByTestId("source-details");
      await expect(details).not.toHaveAttribute("open", "");
      await expect(page.getByTestId("fig-source")).toBeHidden();
      await expect(page.getByTestId("estimated-note")).toBeHidden();
      await expect(page.getByTestId("fig-count")).toHaveCSS("font-size", "28px");
      const summary = details.locator("summary");
      await expect(summary).toHaveText("Fuente y método");
      expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await summary.click();
      await expect(page.getByTestId("estimated-note")).toBeVisible();
      await expect(page.getByTestId("band-note")).toBeVisible();
      for (const id of ["fig-source", "fig-source-level", "fig-period", "fig-calibration"]) {
        if (id === "fig-source-level" && (await page.getByTestId(id).count()) === 0) continue;
        await expect(page.getByTestId(id)).toBeVisible();
      }
      await setPreference(page, "lang-en");
      await expect(short).toHaveText("NASA FIRMS, MODIS and VIIRS · 2005-01 to 2016-12");
      await expect(summary).toHaveText("Source and method");
    });
  });
}

for (const size of SIZES.slice(0, 2)) {
  test.describe(`labels ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("U11: calendar month and year labels never intersect", async ({ page }) => {
      await open(page);
      for (const selector of [".cal-rowtext", ".cal-coltext"]) {
        await expect(async () => {
          const boxes = await page.locator(selector).evaluateAll((els) =>
            els.filter((el) => getComputedStyle(el).visibility !== "hidden").map((el) => {
              const r = el.getBoundingClientRect();
              return { text: el.textContent, x: r.x, y: r.y, width: r.width, height: r.height };
            }),
          );
          expect(boxes.length).toBeGreaterThan(1);
          boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(intersects(a, b), `${a.text} / ${b.text}`).toBe(false)));
        }).toPass({ timeout: 3000 });
      }
      await expect(page.getByRole("rowheader")).toHaveCount(12);
      await expect(page.getByRole("rowheader", { name: "febrero" })).toHaveCount(1);
    });

    test("U12: the tooltip of a bottom row is fully visible", async ({ page }) => {
      await open(page);
      for (const ym of ["2005-12", "2016-12"]) {
        await page.locator(`[data-ym="${ym}"]`).hover();
        const tip = page.getByTestId("calendar-tooltip");
        await expect(tip).toBeVisible();
        const clipped = await tip.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const out: string[] = [];
          if (r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight) out.push("viewport");
          if (getComputedStyle(el).position !== "fixed") {
            for (let p = el.parentElement; p; p = p.parentElement) {
              if (getComputedStyle(p).overflow === "visible") continue;
              const c = p.getBoundingClientRect();
              if (r.left < c.left - 0.5 || r.top < c.top - 0.5 || r.right > c.right + 0.5 || r.bottom > c.bottom + 0.5) out.push(p.className);
            }
          }
          return out;
        });
        expect(clipped).toEqual([]);
      }
    });
  });
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("U2: the header is a static bar at the top of the page", async ({ page }) => {
    await open(page);
    const header = page.getByTestId("hover-header");
    const b = (await header.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height).toBeLessThanOrEqual((await box(page, "left-panel")).y);
    await page.getByTestId("area-name").click();
    expect((await header.boundingBox())!.y).toBe(b.y);
    await page.mouse.wheel(0, 600);
    await expect.poll(async () => (await header.boundingBox())!.y).toBeLessThan(0);
  });

  test("U13: the chosen month is in view inside the grid only, with the month labels pinned", async ({ page }) => {
    // The fixture's 12 years fit a phone: repeat its first year back to 1985 so the grid has to scroll.
    await page.route(
      (url) => url.pathname === "/api/calendar",
      async (route) => {
        const body = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/api/calendar-cordoba-viirs_eq.json"), "utf8"));
        const first = body.months.filter((m: { year: number }) => m.year === 2005);
        for (let year = 2004; year >= 1985; year--) body.months.unshift(...first.map((m: object) => ({ ...m, year })));
        await route.fulfill({ json: body });
      },
    );
    await open(page);
    const wrap = page.locator(".cal-wrap");
    const view = async () => {
      const w = (await wrap.boundingBox())!;
      const c = (await page.locator('[data-ym="2016-12"]').boundingBox())!;
      const label = (await page.getByRole("rowheader", { name: "enero" }).boundingBox())!;
      return { inside: c.x >= label.x + label.width - 1 && c.x + c.width <= w.x + w.width + 1, labelAt: label.x - w.x };
    };
    await expect.poll(async () => (await view()).inside).toBe(true);
    expect(await wrap.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    expect((await view()).labelAt).toBeLessThan(2);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // A year label is either fully past the pinned column or hidden.
    const cut = () =>
      wrap.evaluate((el) => {
        const start = el.querySelector(".cal-corner")!.getBoundingClientRect().right;
        return [...el.querySelectorAll<HTMLElement>(".cal-coltext")]
          .filter((n) => getComputedStyle(n).visibility === "visible")
          .filter((n) => n.getBoundingClientRect().left < start - 1 && n.getBoundingClientRect().right > el.getBoundingClientRect().left)
          .map((n) => n.textContent);
      });
    for (const by of [0, -7, -13]) {
      await wrap.evaluate((el, dx) => (el.scrollLeft += dx), by);
      await expect.poll(cut).toEqual([]);
    }
  });

  test("U14: the dashboard has its natural height, no inner scroll", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: "Tablero" }).click();
    await expect(page.getByTestId("chart-anomaly")).toBeVisible();
    const sizes = await page.locator("#panel-dashboard").evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(sizes.scroll).toBeLessThanOrEqual(sizes.client + 1);
  });
});

test("U9: thousands are always grouped, the total has no decimals and units never break", async ({ page }) => {
  await open(page);
  // 2200 cells: `es` alone would print four digits ungrouped.
  await expect(page.getByTestId("data-cells")).toContainText("2.200 celdas");
  const units = page.getByTestId("fig-anomaly").locator(".unit");
  await expect(units).toHaveCount(2);
  await expect(units.nth(1)).toHaveText(/^· p\d+$/);
  await expect(units.nth(1)).toHaveCSS("white-space", "nowrap");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("dashboard-total")).toHaveText(/^\d{1,3}(\.\d{3})*$/);
});

test("U5: the three series share one row, not truncated, at 260 and 240 px in both languages", async ({ page }) => {
  await open(page);
  const check = async () => {
    const buttons = await page.getByTestId("series").locator("button").evaluateAll((els) =>
      els.map((el) => ({ top: el.getBoundingClientRect().top, over: el.scrollWidth - el.clientWidth, height: el.getBoundingClientRect().height })),
    );
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      expect(b.top).toBe(buttons[0].top);
      expect(b.over).toBeLessThanOrEqual(0);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
  };
  for (const lang of ["lang-es", "lang-en"] as const) {
    await setPreference(page, lang);
    await page.getByTestId("panel-resizer").focus();
    await page.keyboard.press("End");
    await check();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight"); // minimum width
    await check();
  }
});

test("U6: buttons answer to hover, disabled ones do not", async ({ page }) => {
  await open(page);
  const bg = (id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).backgroundColor);
  const idle = await bg("month-prev");
  await page.getByTestId("month-prev").hover();
  await expect.poll(() => bg("month-prev")).not.toBe(idle);
  const off = await bg("month-next");
  await page.getByTestId("month-next").hover({ force: true });
  await page.waitForTimeout(250);
  expect(await bg("month-next")).toBe(off);
});

/** Serves the calendar fixtures with the latest month (2016-12) reshaped like an estimated one of the real export. */
async function estimatedLatest(page: Page, patch: Record<string, unknown>) {
  await page.route(
    (url) => url.pathname === "/api/calendar",
    async (route) => {
      const { scale = "viirs_eq" } = route.request().postDataJSON() as { scale?: string };
      const body = JSON.parse(readFileSync(join(import.meta.dirname, `fixtures/api/calendar-cordoba-${scale}.json`), "utf8"));
      Object.assign(body.months.at(-1), patch);
      await route.fulfill({ json: body });
    },
  );
}

test("estimated from another VIIRS satellite: its own note, also beside the reported VIIRS figure", async ({ page }) => {
  await estimatedLatest(page, { viirs_eq_status: "estimated", viirs_reported: 105.49 });
  await open(page);
  const note = page.getByTestId("estimated-note");
  await expect(page.getByTestId("fig-count")).toContainText("estimado");
  await expect(note).toContainText("se usa NOAA-20 o NOAA-21");
  await expect(note).not.toContainText("a partir de MODIS");

  await page.getByTestId("series-reported").click();
  await expect(page.getByTestId("fig-viirs")).toContainText("estimado");
  // The flag stays inside the card's padding, beside the figure or under it.
  const flag = (await page.getByTestId("fig-viirs").locator(".flag").boundingBox())!;
  const card = await box(page, "inspector");
  expect(flag.x + flag.width).toBeLessThanOrEqual(card.x + card.width - 15);
  await expect(page.getByTestId("fig-modis")).not.toContainText("estimado");
  await expect(note).toContainText("se usa NOAA-20 o NOAA-21");
  await page.getByRole("tab", { name: "Tablero" }).click();
  await expect(page.getByTestId("chart-monthly")).toContainText(/VIIRS reportado [\d.,]+ \(estimado\)/);
});

test("estimated MODIS-eq says it comes from VIIRS", async ({ page }) => {
  await estimatedLatest(page, { modis_eq_status: "estimated" });
  await open(page);
  await page.getByTestId("series-modis_eq").click();
  await expect(page.getByTestId("estimated-note")).toContainText("MODIS-eq de este mes es 'estimado' a partir de VIIRS");
});

test("the inspector keeps separators with what follows and shows no period range", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await open(page);
  await expect(page.getByTestId("inspector-range")).toHaveCount(0);
  for (const id of ["fig-anomaly", "fig-most-active"]) {
    const tops = await page.getByTestId(id).locator(".unit").evaluateAll((els) => els.map((e) => e.getClientRects().length));
    expect(tops).toEqual([1, 1]);
    await expect(page.getByTestId(id).locator(".unit").last()).toHaveText(/^· /);
    expect((await box(page, id)).height, `${id} on one line`).toBeLessThan(30);
  }
  await expect(page.getByTestId("fig-most-active")).toContainText(/sept? \d{4}|[a-z]{3,4} \d{4}/);
});

test("a narrow map does not repeat the stepper's month, a wide one shows it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const month = page.getByTestId("map-month");
  expect((await month.boundingBox())!.width).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("map-count")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect.poll(async () => (await month.boundingBox())!.width).toBeGreaterThan(20);
});

test("phone header: the title is on one line, left, beside the flame", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const header = page.getByTestId("hover-header");
  const img = (await header.locator("img").boundingBox())!;
  const title = header.locator("span");
  const t = (await title.boundingBox())!;
  expect(img.x - (await header.boundingBox())!.x).toBeLessThan(16);
  expect(t.x - (img.x + img.width)).toBeLessThan(12);
  expect(await title.evaluate((el) => el.getClientRects().length)).toBe(1);
  expect(t.height).toBeLessThan(24);
});
