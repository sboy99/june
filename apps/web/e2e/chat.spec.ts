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

test("grows the input to five lines, then scrolls inside it", async ({ page }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Message June" });
  const height = async () => (await input.boundingBox())?.height ?? Number.NaN;
  await expect(input).toBeVisible();
  const line = await height();
  const type = async (lines: number) => {
    await input.fill("");
    for (let i = 1; i < lines; i++) await input.press("Shift+Enter");
  };

  await type(5);
  expect(await height()).toBe(line * 5);

  await type(8);
  expect(await height()).toBe(line * 5);
  expect(await input.evaluate((area) => area.scrollHeight > area.clientHeight)).toBe(true);
});

test("shows what you send at once, and June's reply as it streams", async ({ page }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Message June" });

  await input.fill("Where do we cross the river?");
  await input.press("Enter");

  const log = page.getByTestId("chat-log");
  await expect(log.getByText("Where do we cross the river?", { exact: true })).toBeInViewport();
  await expect(input).toHaveValue("");
  await expect(log.locator("[data-caret]")).toBeInViewport();
  await expect(log.locator("[data-caret]")).toHaveCount(0, { timeout: 20_000 });
  await expect(log.getByRole("article").last()).toContainText("JUNE");
  await expect(log.getByRole("article").last()).toBeInViewport({ ratio: 1 });
});

test("hands focus to the input from the composer menu, and takes its shortcuts", async ({
  page,
}) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Message June" });
  const more = page.getByRole("button", { name: "Add context and tools" });

  await more.click();
  await page.getByRole("menuitem", { name: /route\.plan/ }).click();

  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Route to ");

  await input.press("ControlOrMeta+Shift+E");

  await expect(page.getByRole("list", { name: "Attached memories" })).toBeVisible();

  await more.click();
  await page.keyboard.press("Escape");

  await expect(more).toBeFocused();
});
