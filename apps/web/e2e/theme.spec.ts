import { expect, test } from "@playwright/test";

// Blocking the app bundle leaves only the inline boot script to set the theme.
const APP_BUNDLE = "**/src/main.tsx";

test("sets the stored theme before the app loads", async ({ page }) => {
  await page.route(APP_BUNDLE, (route) => route.abort());
  await page.addInitScript(() => localStorage.setItem("june.theme", "one-light"));

  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "one-light");
});

test("opens in Modest Dark when nothing is stored", async ({ page }) => {
  await page.route(APP_BUNDLE, (route) => route.abort());
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "modest-dark");
});

test("paints the page in the active theme's colours", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("june.theme", "one-light"));

  await page.goto("/");

  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(250, 250, 250)");
});

test("loads IBM Plex from Google Fonts", async ({ page }) => {
  await page.goto("/");

  const stylesheet = page.locator('link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]');
  await expect(stylesheet).toHaveAttribute("href", /IBM\+Plex\+Sans.*IBM\+Plex\+Mono/);
});
