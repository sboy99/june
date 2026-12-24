import { themes } from "@june/tokens/names";
import { expect, test } from "@playwright/test";
import { VIEWS } from "../src/app/routes.ts";

const WIDTHS = [1440, 1024, 760, 400];
const HEIGHT = 800;
// The sample threads are dated from now, and rows show their age: the clock and zone stand still.
const NOW = new Date("2026-01-15T14:00:00Z");
test.use({ timezoneId: "UTC" });

// Text renders differently per system. The baselines are Linux ones, from the Playwright image CI runs.
test.skip(process.platform !== "linux", "Screenshot baselines are Linux only.");

for (const { id } of themes) {
  for (const width of WIDTHS) {
    for (const view of VIEWS) {
      test(`${view} at ${width}px in ${id}`, async ({ page }) => {
        await page.addInitScript((theme) => localStorage.setItem("june.theme", theme), id);
        await page.clock.setFixedTime(NOW);
        await page.setViewportSize({ width, height: HEIGHT });
        await page.goto(`/#${view}`);
        await expect(page.getByRole("navigation", { name: "View" })).toBeVisible();
        await expect(page.getByRole("tab").first()).toBeVisible();
        if (view === "chat") await expect(page.getByRole("article").first()).toBeVisible();
        if (view === "visualize") {
          await expect(page.getByRole("region", { name: "Step inspector" })).toBeVisible();
        }
        if (view === "memory") {
          await expect(page.getByRole("list", { name: "Memories" })).toBeVisible();
        }
        if (view === "schedules") {
          await expect(page.getByRole("list", { name: "Schedules" })).toBeVisible();
          await expect(page.getByRole("list", { name: "Recent runs" })).toBeVisible();
          await expect(page.getByText(/^last /).first()).toBeVisible();
        }
        // The narrow widths close the panel that holds the peek.
        if (width >= 1024) {
          await expect(page.getByRole("list", { name: "What June remembers" })).toBeVisible();
        }
        // The next run is read after the view, and the status bar drops it below 820px.
        if (width >= 820) await expect(page.getByRole("link", { name: /^next: / })).toBeVisible();
        // The field report starts closed below 1100px.
        if (width > 1100) {
          const report = page.getByRole("complementary", { name: "Field report" });
          await expect(report.getByText("drainage line")).toBeVisible();
          await expect(report.getByText("wind.watch")).toBeVisible();
        }
        // A missing web font would pass for a change in the layout.
        const fonts = await page.evaluate(async () => {
          await document.fonts.ready;
          return (await document.fonts.load('13px "IBM Plex Sans"')).length;
        });
        expect(fonts, "IBM Plex did not load").toBeGreaterThan(0);

        await expect(page).toHaveScreenshot(`${view}-${width}-${id}.png`);
      });
    }
  }
}
