import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Button } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

inEveryTheme(() => {
  test.each(["default", "primary", "danger"] as const)(
    "%s button is named and clicks",
    (variant) => {
      const onClick = vi.fn();
      render(
        <Button variant={variant} onClick={onClick}>
          Leave it
        </Button>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Leave it" }));

      expect(onClick).toHaveBeenCalledOnce();
    },
  );

  test("the more button is named by its label, not its glyph", () => {
    render(
      <Button variant="more" aria-label="Add context and tools">
        ⋯
      </Button>,
    );

    expect(screen.getByRole("button", { name: "Add context and tools" })).toBeDefined();
  });

  test("does not submit the form around it", () => {
    render(<Button>Cancel</Button>);

    expect(screen.getByRole("button", { name: "Cancel" }).getAttribute("type")).toBe("button");
  });
});
