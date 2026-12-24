import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ModelChip } from "../index.ts";
import { focused, press } from "./keys.ts";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const chip = () => screen.getByRole("button", { name: /^Model:/ });
const model = (name: string) => screen.getByRole("menuitemradio", { name });

async function openMenu() {
  chip().focus();
  press("Enter");
  await waitFor(() => expect(screen.getByRole("menu")).toBeDefined());
}

test("shows the first configured model until another is chosen", () => {
  render(<ModelChip />);

  expect(chip().textContent).toBe("claude-sonnet-5-5");
});

test("lists the configured models with a check on the current one", async () => {
  render(<ModelChip />);

  await openMenu();

  expect(screen.getAllByRole("menuitemradio").map((row) => row.textContent)).toEqual([
    "claude-sonnet-5-5✓",
    "claude-opus-5-5",
    "claude-haiku-5-5",
  ]);
});

test("choosing a model shows it on the chip, says so and remembers it", async () => {
  render(<ModelChip />);
  await openMenu();

  model("claude-opus-5-5").click();

  await focused(chip);
  expect(chip().textContent).toBe("claude-opus-5-5");
  expect(screen.getByRole("listitem").textContent).toBe("Model: claude-opus-5-5");
  cleanup();
  render(<ModelChip />);
  expect(chip().textContent).toBe("claude-opus-5-5");
});

test("falls back to the first model when the stored one is no longer configured", () => {
  localStorage.setItem("june.model", "claude-retired");

  render(<ModelChip />);

  expect(chip().textContent).toBe("claude-sonnet-5-5");
});

test("still changes the model when storage is blocked", async () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  render(<ModelChip />);
  await openMenu();

  model("claude-haiku-5-5").click();

  await waitFor(() => expect(chip().textContent).toBe("claude-haiku-5-5"));
});
