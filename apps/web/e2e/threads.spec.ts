import { expect, test } from "@playwright/test";

test("keeps the open thread across a reload, and gives back a closed tab", async ({ page }) => {
  await page.goto("/");
  const depot = page.getByRole("tab", { name: /^Depot cache audit/ });
  const full = "Depot cache audit and the argument about space";

  await depot.click();
  await page.reload();
  await expect(depot).toHaveAttribute("aria-selected", "true");
  await expect(depot).toHaveAttribute("title", full);

  await page.getByTitle(`Close ${full}`).click();
  await expect(depot).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(depot).toBeVisible();
});

test("caps a tab at 168px", async ({ page }) => {
  await page.goto("/");
  const tab = page.getByRole("tab", { name: /^Depot cache audit/ });

  // The tab and its × share the cap.
  const width = await tab.evaluate(
    (element) => element.parentElement?.getBoundingClientRect().width,
  );

  expect(width).toBe(168);
});
