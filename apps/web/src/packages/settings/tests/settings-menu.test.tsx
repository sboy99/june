import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ThemeProvider } from "../../theme/index.ts";
import { SettingsMenu } from "../index.ts";
import { focused, press } from "./keys.ts";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const gear = () => screen.getByRole("button", { name: "Settings" });
const themes = () => screen.getByRole("menuitem", { name: /Themes/ });
const theme = (name: RegExp) => screen.getByRole("menuitemradio", { name });

function renderMenu() {
  render(
    <ThemeProvider>
      <SettingsMenu />
    </ThemeProvider>,
  );
}

async function openThemes() {
  gear().focus();
  press("Enter");
  await focused(themes);
  press("ArrowRight");
  await focused(() => theme(/Modest Dark/));
}

test("lists the five themes with their swatches, kind and a check on the current one", async () => {
  renderMenu();

  await openThemes();

  const rows = screen.getAllByRole("menuitemradio");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Modest Darkdark✓",
    "One Darkdark",
    "Gruvbox Darkdark",
    "One Lightlight",
    "Gruvbox Lightlight",
  ]);
  expect(theme(/Modest Dark/).getAttribute("aria-checked")).toBe("true");
  const swatches = [...theme(/One Light/).querySelectorAll<HTMLElement>("[data-swatch] > *")];
  expect(swatches.map((swatch) => swatch.style.backgroundColor)).toEqual([
    "rgb(250, 250, 250)",
    "rgb(220, 220, 221)",
    "rgb(62, 95, 214)",
  ]);
});

test("picking a theme applies it and moves the check", async () => {
  renderMenu();
  await openThemes();
  press("ArrowDown");
  await focused(() => theme(/One Dark/));

  press("Enter");

  expect(document.documentElement.dataset.theme).toBe("one-dark");
  await focused(gear);
  press("Enter");
  await focused(themes);
  expect(themes().textContent).toContain("One Dark");
});

test("Escape closes the menus and returns focus to the gear", async () => {
  renderMenu();
  await openThemes();

  press("Escape");

  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await focused(gear);
});
