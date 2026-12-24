import { expect, test } from "@playwright/test";

const WIDE = { width: 1280, height: 800 };
const PHONE = { width: 400, height: 800 };

test("stacks labels over the text and hides timestamps on a phone", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto("/");
  const row = page.getByRole("article").first();
  const label = row.getByText("YOU", { exact: true });
  const text = row.getByText(/^Need to get from the mall/);
  const stamp = row.locator("time");
  const top = async (part: typeof label) => (await part.boundingBox())?.y ?? Number.NaN;

  await expect(stamp).toBeVisible();
  expect(await top(text)).toBeLessThan((await top(label)) + 10);

  await page.setViewportSize(PHONE);

  await expect(stamp).toBeHidden();
  const labelBox = await label.boundingBox();
  expect(await top(text)).toBeGreaterThanOrEqual((labelBox?.y ?? 0) + (labelBox?.height ?? 0));
});

test("takes a tool row to Visualize", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: /route\.plan/ }).click();

  await expect(page).toHaveURL(/#visualize$/);
});
