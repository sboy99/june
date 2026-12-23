import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { Dot } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

inEveryTheme(() => {
  test.each(["live", "fail", "warn", "accent", "off"] as const)(
    "a labelled %s dot is announced by its label",
    (tone) => {
      render(<Dot tone={tone} label="walking point" />);

      expect(screen.getByRole("img", { name: "walking point" })).toBeDefined();
    },
  );

  test("an unlabelled dot is decoration, hidden from screen readers", () => {
    const { container } = render(<Dot tone="live" />);

    expect(screen.queryByRole("img")).toBeNull();
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});
