import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { Kbd } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

inEveryTheme(() => {
  test("marks the combo up as keyboard input", () => {
    render(<Kbd>⌘B</Kbd>);

    expect(screen.getByText("⌘B").tagName).toBe("KBD");
  });
});
