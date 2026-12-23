import { render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";
import { SettingsIcon } from "../icons.ts";
import {
  IconButton,
  Menu,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  Submenu,
} from "../index.ts";
import { press } from "./keys.ts";
import { inEveryTheme } from "./themes.ts";

function Settings() {
  const [theme, setTheme] = useState("Modest Dark");
  return (
    <Menu
      trigger={
        <IconButton label="Settings">
          <SettingsIcon />
        </IconButton>
      }
    >
      <Submenu label="Themes" value={theme}>
        <MenuRadioGroup value={theme} onValueChange={setTheme}>
          <MenuRadioItem value="Modest Dark">Modest Dark</MenuRadioItem>
          <MenuRadioItem value="One Light">One Light</MenuRadioItem>
        </MenuRadioGroup>
      </Submenu>
      <MenuSeparator />
      <MenuItem onSelect={() => {}}>Reset sample data</MenuItem>
    </Menu>
  );
}

const trigger = () => screen.getByRole("button", { name: "Settings" });
const themes = () => screen.getByRole("menuitem", { name: /Themes/ });
const theme = (name: string) => screen.getByRole("menuitemradio", { name });
const focused = (element: () => HTMLElement) =>
  waitFor(() => expect(document.activeElement).toBe(element()));

async function openSubmenu() {
  trigger().focus();
  press("Enter");
  await focused(themes);
  press("ArrowRight");
  await focused(() => theme("Modest Dark"));
}

inEveryTheme(() => {
  test("ArrowRight opens the submenu, showing which choice is on", async () => {
    render(<Settings />);

    await openSubmenu();

    expect(themes().getAttribute("aria-expanded")).toBe("true");
    expect(theme("Modest Dark").getAttribute("aria-checked")).toBe("true");
    expect(theme("One Light").getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("separator")).toBeDefined();
  });

  test("ArrowLeft closes only the submenu and returns to its row", async () => {
    render(<Settings />);
    await openSubmenu();

    press("ArrowLeft");

    await focused(themes);
    expect(screen.queryByRole("menuitemradio")).toBeNull();
  });

  test("Enter picks a choice, closes both menus and returns focus", async () => {
    render(<Settings />);
    await openSubmenu();
    press("ArrowDown");
    await focused(() => theme("One Light"));

    press("Enter");

    expect(screen.queryByRole("menu")).toBeNull();
    await focused(trigger);

    press("Enter");
    await focused(themes);
    expect(themes().textContent).toContain("One Light");
  });

  test("Escape in the submenu closes everything and returns focus", async () => {
    render(<Settings />);
    await openSubmenu();

    press("Escape");

    expect(screen.queryByRole("menu")).toBeNull();
    await focused(trigger);
  });
});
