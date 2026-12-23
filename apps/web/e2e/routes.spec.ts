import { expect, test } from "@playwright/test";

test("keeps the view across reload and goes back to the last one", async ({ page }) => {
  await page.goto("/");
  const view = page.getByRole("navigation", { name: "View" });

  await view.getByRole("link", { name: "Schedules" }).click();
  await view.getByRole("link", { name: "Memory" }).click();
  await page.reload();
  await expect(page.getByRole("region", { name: "Memory" })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/#schedules$/);
  await expect(page.getByRole("region", { name: "Schedules" })).toBeVisible();
});

for (const { width, wind, dusk, model } of [
  { width: 1024, wind: true, dusk: true, model: true },
  { width: 760, wind: false, dusk: true, model: true },
  { width: 400, wind: false, dusk: false, model: false },
]) {
  test(`makes room in the status bar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const status = page.getByRole("contentinfo");

    await expect(status.getByText("walking point")).toBeVisible();
    await expect(status.getByText("wind:")).toBeVisible({ visible: wind });
    await expect(status.getByText("dusk:")).toBeVisible({ visible: dusk });
    await expect(status.getByRole("button", { name: /^Model:/ })).toBeVisible({ visible: model });
  });
}
