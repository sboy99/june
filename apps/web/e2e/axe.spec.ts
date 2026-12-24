import AxeBuilder from "@axe-core/playwright";
import { themes } from "@june/tokens/names";
import { expect, type Page, test } from "@playwright/test";

/** What axe calls serious or worse, as lines a failure can be read from. */
async function seriousIssues(page: Page): Promise<string[]> {
  const axe = new AxeBuilder({ page });
  // An open menu hides the page behind it from screen readers and holds the focus, so nothing in
  // there can be reached. axe cannot see the focus trap and reports every button in it.
  if (await page.getByRole("menu").first().isVisible()) axe.disableRules("aria-hidden-focus");
  const { violations } = await axe.analyze();
  return violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html} ${node.failureSummary}`));
}

const openSettings = async (page: Page) => {
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
};

// What lets the check above skip `aria-hidden-focus`.
test("keeps the focus inside an open menu", async ({ page }) => {
  await page.goto("/");
  await openSettings(page);

  for (let press = 0; press < 4; press++) await page.keyboard.press("Tab");

  await expect(page.locator('[role="menu"]:focus-within')).toHaveCount(1);
});

for (const { id } of themes) {
  test.describe(id, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((theme) => localStorage.setItem("june.theme", theme), id);
      await page.goto("/");
    });

    test("has no serious issues with menus closed", async ({ page }) => {
      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues on the memory view", async ({ page }) => {
      await page.goto("/#memory");
      await expect(page.getByRole("list", { name: "Memories" })).toBeVisible();

      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues on the visualize view", async ({ page }) => {
      await page.goto("/#visualize");
      await expect(page.getByRole("region", { name: "Step inspector" })).toBeVisible();

      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues on the schedules view", async ({ page }) => {
      await page.goto("/#schedules");
      await expect(page.getByRole("list", { name: "Recent runs" })).toBeVisible();

      expect(await seriousIssues(page)).toEqual([]);

      await page.getByRole("button", { name: "New schedule" }).click();
      await expect(page.getByRole("form", { name: "New schedule" })).toBeVisible();

      expect(await seriousIssues(page)).toEqual([]);
      await page.getByRole("button", { name: "Cancel" }).click();

      await page
        .getByRole("button", { name: /^Delete / })
        .first()
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();

      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues with the settings menu open", async ({ page }) => {
      await openSettings(page);
      await page.getByRole("menuitem", { name: "Reset local data" }).hover();

      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues with the themes submenu open", async ({ page }) => {
      await openSettings(page);
      await page.getByRole("menuitem", { name: /^Themes/ }).click();
      // A highlighted row has the weakest contrast: the dark kind and the light kind.
      for (const name of [/^Modest Dark/, /^One Light/]) {
        await page.getByRole("menuitemradio", { name }).hover();
        expect(await seriousIssues(page)).toEqual([]);
      }
      // The row that opened it stays filled while the pointer is inside.
      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues with the model menu open", async ({ page }) => {
      await page.getByRole("button", { name: /^Model:/ }).click();
      await page.getByRole("menuitemradio").first().hover();

      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues with the reset dialog open", async ({ page }) => {
      await openSettings(page);
      await page.getByRole("menuitem", { name: "Reset local data" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();

      expect(await seriousIssues(page)).toEqual([]);
    });

    test("has no serious issues with a panel over the content", async ({ page }) => {
      await page.setViewportSize({ width: 400, height: 800 });
      await page.getByRole("button", { name: "Toggle routes panel" }).click();

      expect(await seriousIssues(page)).toEqual([]);
    });
  });
}
