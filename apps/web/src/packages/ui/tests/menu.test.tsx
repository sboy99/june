import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Button, Menu, MenuItem } from "../index.ts";
import { press } from "./keys.ts";
import { inEveryTheme } from "./themes.ts";

function Composer({ onAttach = () => {}, onCount = () => {} }) {
  return (
    <Menu
      trigger={
        <Button variant="more" aria-label="Add context and tools">
          ⋯
        </Button>
      }
    >
      <MenuItem hint="⌘M" onSelect={onAttach}>
        Attach memory
      </MenuItem>
      <MenuItem onSelect={onCount}>Count the noise</MenuItem>
    </Menu>
  );
}

const trigger = () => screen.getByRole("button", { name: "Add context and tools" });
const item = (name: RegExp) => screen.getByRole("menuitem", { name });

async function open() {
  trigger().focus();
  press("Enter");
  await waitFor(() => expect(document.activeElement).toBe(item(/Attach memory/)));
}

inEveryTheme(() => {
  test("opens with Enter, named by its trigger, on the first item", async () => {
    render(<Composer />);

    await open();

    expect(screen.getByRole("menu", { name: "Add context and tools" })).toBeDefined();
    expect(item(/Attach memory/).textContent).toContain("⌘M");
  });

  test("arrows move between items", async () => {
    render(<Composer />);
    await open();

    press("ArrowDown");
    await waitFor(() => expect(document.activeElement).toBe(item(/Count the noise/)));
    press("ArrowUp");

    await waitFor(() => expect(document.activeElement).toBe(item(/Attach memory/)));
  });

  test("Enter runs the item, closes the menu and returns focus", async () => {
    const onAttach = vi.fn();
    const onCount = vi.fn();
    render(<Composer onAttach={onAttach} onCount={onCount} />);
    await open();
    press("ArrowDown");
    await waitFor(() => expect(document.activeElement).toBe(item(/Count the noise/)));

    press("Enter");

    expect(onCount).toHaveBeenCalledOnce();
    expect(onAttach).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  test("Escape closes without running anything and returns focus", async () => {
    const onAttach = vi.fn();
    render(<Composer onAttach={onAttach} />);
    await open();

    press("Escape");

    expect(screen.queryByRole("menu")).toBeNull();
    expect(onAttach).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });

  test("a click on the trigger opens it too", () => {
    render(<Composer />);

    fireEvent.pointerDown(trigger(), { button: 0 });

    expect(screen.getByRole("menu")).toBeDefined();
  });
});
