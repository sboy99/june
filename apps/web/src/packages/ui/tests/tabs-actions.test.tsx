import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { Tabs } from "../index.ts";
import { press } from "./keys.ts";

afterEach(cleanup);

const ALL = [
  { value: "mall", label: "Mall" },
  { value: "depot", label: "Depot" },
  { value: "tower", label: "Tower" },
];

function Closable({ onAdd }: { readonly onAdd?: () => void }) {
  const [open, setOpen] = useState(ALL);
  const [value, setValue] = useState("depot");
  return (
    <Tabs
      label="Chats"
      value={value}
      onValueChange={setValue}
      tabs={open}
      onClose={(closed) => setOpen((tabs) => tabs.filter((tab) => tab.value !== closed))}
      add={onAdd ? { label: "New route", onAdd } : undefined}
    />
  );
}

const names = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const selected = () => screen.getByRole("tab", { selected: true });
// The pointer's way to close. Hidden from screen readers: a tab list holds only tabs.
const closer = (name: string) => screen.getByTitle(`Close ${name}`);

test("each tab has a close button for the pointer", () => {
  render(<Closable />);

  fireEvent.click(closer("Mall"));

  expect(names()).toEqual(["Depot", "Tower"]);
  expect(screen.getByRole("tablist").querySelectorAll("button:not([aria-hidden])")).toHaveLength(2);
});

test.each(["Delete", "Backspace"])(
  "%s closes the focused tab and opens its neighbour",
  async (key) => {
    render(<Closable />);
    screen.getByRole("tab", { name: "Depot" }).focus();

    press(key);

    await waitFor(() => expect(names()).toEqual(["Mall", "Tower"]));
    expect(selected().textContent).toBe("Mall");
    expect(document.activeElement).toBe(selected());
  },
);

test("a tab says which key closes it", () => {
  render(<Closable />);

  expect(screen.getByRole("tab", { name: "Mall" }).getAttribute("aria-keyshortcuts")).toBe(
    "Delete",
  );
});

test("the add button stands outside the tab list", () => {
  const onAdd = vi.fn();
  render(<Closable onAdd={onAdd} />);

  const add = screen.getByRole("button", { name: "New route" });
  fireEvent.click(add);

  expect(onAdd).toHaveBeenCalledOnce();
  expect(screen.getByRole("tablist").contains(add)).toBe(false);
});

test("an empty panel is not a tab stop", () => {
  render(<Closable />);

  expect(screen.getByRole("tabpanel").getAttribute("tabindex")).toBe("-1");
});
