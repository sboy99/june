import { expect, type Page, test } from "@playwright/test";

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

const log = (page: Page) => page.getByTestId("chat-log");

/** How far the log is from showing its last line. */
const fromEnd = (page: Page) =>
  log(page).evaluate(
    ({ scrollHeight, scrollTop, clientHeight }) => scrollHeight - scrollTop - clientHeight,
  );

/** Sends a message with a reply of several lines, and waits for its first words. */
async function startReply(page: Page) {
  await page.setViewportSize(PHONE);
  await page.goto("/?seed=long");
  await page.getByRole("textbox", { name: "Message June" }).fill("help");
  await page.getByRole("textbox", { name: "Message June" }).press("Enter");
  await expect(log(page).locator("[data-caret]")).toBeInViewport();
}

const replied = (page: Page) =>
  expect(page.getByRole("button", { name: /Send/ })).toBeVisible({ timeout: 20_000 });

/** Scrolls to this far above the end, as a reader does. */
const scrollUp = (page: Page, above: number) =>
  log(page).evaluate((element, by) => {
    element.scrollTop = element.scrollHeight - element.clientHeight - by;
  }, above);

test("stays at the end of a streaming reply for a reader within 80px of it", async ({ page }) => {
  await startReply(page);

  await scrollUp(page, 60);
  await replied(page);

  await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
});

/** The row at the top of the log, and how far below the top it starts. */
const atTop = (page: Page) =>
  log(page).evaluate((element) => {
    const { top } = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll("[data-index]")];
    const row = rows.find((candidate) => candidate.getBoundingClientRect().bottom > top);
    return row && { text: row.textContent, at: Math.round(row.getBoundingClientRect().top - top) };
  });

test("leaves a reader who scrolled further up where they are", async ({ page }) => {
  await startReply(page);

  await scrollUp(page, 120);
  const left = await atTop(page);
  await replied(page);
  // The log is read again once June is done.
  await page.waitForTimeout(500);

  expect(await atTop(page)).toEqual(left);
});

test("keeps the last line in view as the input grows", async ({ page }) => {
  await page.goto("/?seed=long");
  const input = page.getByRole("textbox", { name: "Message June" });
  await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);

  for (let line = 1; line < 5; line++) await input.press("Shift+Enter");

  await expect.poll(() => fromEnd(page)).toBeLessThanOrEqual(1);
});

/** The fake thinks this long before June's first `delta`, which follows one tick later. */
const THINK_MS = 600;
const DELTA_MS = 16;
const FIRST_TOKEN_BUDGET_MS = 100;

// On a paused clock, so that the wait is the app's own and not the machine's.
test("shows the first token within 100 ms of the event that carries it", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Message June" });
  await expect(input).toBeVisible();
  await page.clock.pauseAt(Date.now() + 60_000);

  // A message June answers without a tool.
  await input.fill("help");
  await input.press("Enter");
  await page.clock.runFor(THINK_MS);
  const caret = log(page).locator("[data-caret]");
  await expect(caret).toHaveCount(0);

  await page.clock.runFor(DELTA_MS + FIRST_TOKEN_BUDGET_MS);

  await expect(caret).toBeVisible();
});
