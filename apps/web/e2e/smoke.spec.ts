import { expect, test } from "@playwright/test";

test("opens the app and finds the root element", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator("#root")).toBeAttached();
  await expect(page.getByRole("main", { name: "june" })).toBeVisible();
});
