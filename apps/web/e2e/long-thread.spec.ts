import { expect, type Page, test } from "@playwright/test";

const LONGEST_TASK_MS = 50;
/** Less than a screen, so that no row is stepped over. */
const STEP_PX = 400;

const log = (page: Page) => page.getByTestId("chat-log");

/** The log's first and last lines, as `?seed=long` writes them. */
const first = (page: Page) => log(page).getByText("Waypoint 1. What's ahead?", { exact: true });
const newest = (page: Page) => log(page).getByText("Waypoint 1000. What's ahead?", { exact: true });

/** Scrolls a step a frame, pausing where a page has to load, until the end in that direction. */
function scrollThrough(page: Page, step: number) {
  return log(page).evaluate(async (element, by) => {
    const frame = () => new Promise(requestAnimationFrame);
    // Frames that moved nothing: an older page may still be on its way.
    let still = 0;
    while (still < 10) {
      const before = element.scrollTop;
      element.scrollTop += by;
      await frame();
      still = element.scrollTop === before ? still + 1 : 0;
    }
  }, step);
}

test("opens a 2,000-message thread and scrolls it end to end without a long task", async ({
  page,
}) => {
  test.slow();
  // Starts on the other thread, so that opening the long one can be watched from before it starts.
  await page.addInitScript(() => {
    localStorage.setItem("june.threads", JSON.stringify({ state: { activeId: "short" } }));
  });
  await page.goto("/?seed=long");
  await expect(page.getByText("How full?")).toBeVisible();
  await page.evaluate(() => {
    const tasks: number[] = [];
    new PerformanceObserver((list) => {
      tasks.push(...list.getEntries().map((entry) => entry.duration));
    }).observe({ type: "longtask" });
    Object.assign(window, { longTasks: tasks });
  });

  await page.getByRole("tab", { name: "The long walk" }).click();
  await expect(newest(page)).toBeInViewport();
  await scrollThrough(page, -STEP_PX);
  await expect(first(page)).toBeInViewport();
  await scrollThrough(page, STEP_PX);
  await expect(newest(page)).toBeInViewport();

  const tasks = await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks);
  expect(tasks.filter((duration) => duration > LONGEST_TASK_MS)).toEqual([]);
  // The list holds the rows near the screen, not the thread.
  expect(await log(page).getByRole("article").count()).toBeLessThan(40);
});

/** The row at the top of the log, and how far below the top it starts. */
function atTop(page: Page) {
  return log(page).evaluate((element) => {
    const { top } = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll("[data-index]")];
    const row = rows.find((candidate) => candidate.getBoundingClientRect().bottom > top);
    return row && { text: row.textContent, at: Math.round(row.getBoundingClientRect().top - top) };
  });
}

test("keeps each thread's place while moving between tabs and views", async ({ page }) => {
  await page.goto("/?seed=long");
  await expect(newest(page)).toBeInViewport();
  // Far enough up to have read an older page.
  for (let i = 0; i < 40; i++) {
    await log(page).evaluate((element) => {
      element.scrollTop -= 500;
    });
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  await page.waitForTimeout(500);
  const left = await atTop(page);

  await page.getByRole("tab", { name: "Depot" }).click();
  await expect(page.getByText("How full?")).toBeVisible();
  await page.getByRole("tab", { name: "The long walk" }).click();

  await expect.poll(() => atTop(page)).toEqual(left);

  await page.getByRole("link", { name: "Memory" }).click();
  await page.getByRole("link", { name: "Chat" }).click();

  await expect.poll(() => atTop(page)).toEqual(left);
});
