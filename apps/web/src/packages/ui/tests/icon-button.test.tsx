import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, test, vi } from "vitest";
import { SettingsIcon } from "../icons.ts";
import { IconButton } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

inEveryTheme(() => {
  test("is named by its label, which is also its tooltip", () => {
    const onClick = vi.fn();
    render(
      <IconButton label="Settings" onClick={onClick}>
        <SettingsIcon />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Settings" });

    fireEvent.click(button);

    expect(button.getAttribute("title")).toBe("Settings");
    expect(onClick).toHaveBeenCalledOnce();
  });

  test("takes a tooltip that names the shortcut without changing its name", () => {
    render(
      <IconButton label="Close routes panel" title="Close (⌘B)">
        ×
      </IconButton>,
    );

    expect(screen.getByRole("button", { name: "Close routes panel" }).title).toBe("Close (⌘B)");
  });

  test("passes a ref and ARIA state through, so it can open a menu", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <IconButton ref={ref} label="Settings" aria-expanded>
        <SettingsIcon />
      </IconButton>,
    );

    expect(screen.getByRole("button", { name: "Settings", expanded: true })).toBe(ref.current);
  });
});
