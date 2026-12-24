import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ThemeProvider } from "../../theme/index.ts";
import { SettingsMenu } from "../index.ts";
import { focused, press } from "./keys.ts";

const reload = vi.fn();

beforeEach(() => {
  vi.stubGlobal("location", { reload });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  reload.mockReset();
  vi.unstubAllGlobals();
});

const gear = () => screen.getByRole("button", { name: "Settings" });
const resetRow = () => screen.getByRole("menuitem", { name: "Reset local data" });
const leave = () => screen.getByRole("button", { name: "Leave it" });

async function askToReset() {
  localStorage.setItem("june.theme", "one-light");
  localStorage.setItem("june.panels", "closed");
  render(
    <ThemeProvider>
      <SettingsMenu />
    </ThemeProvider>,
  );
  gear().focus();
  press("Enter");
  await focused(() => screen.getByRole("menuitem", { name: /Themes/ }));
  press("ArrowDown");
  await focused(resetRow);
  press("Enter");
  await screen.findByRole("dialog", { name: "Reset local data?" });
  await focused(leave);
}

test("asks before touching anything", async () => {
  await askToReset();

  expect(localStorage.getItem("june.panels")).toBe("closed");
  expect(reload).not.toHaveBeenCalled();
});

test.each([
  ["Leave it", () => leave().click()],
  ["Escape", () => press("Escape")],
])("%s keeps the data and returns focus to the gear", async (_, dismiss) => {
  await askToReset();

  dismiss();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await focused(gear);
  expect(document.body.style.pointerEvents).not.toBe("none");
  expect(localStorage.getItem("june.panels")).toBe("closed");
  expect(reload).not.toHaveBeenCalled();
});

test("Reset clears everything stored except the theme, then reloads", async () => {
  await askToReset();

  screen.getByRole("button", { name: "Reset" }).click();

  expect({ ...localStorage }).toEqual({ "june.theme": "one-light" });
  expect(reload).toHaveBeenCalledOnce();
});
