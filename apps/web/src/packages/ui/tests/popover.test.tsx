import { render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { Button, Popover } from "../index.ts";
import { press } from "./keys.ts";
import { inEveryTheme } from "./themes.ts";

inEveryTheme(() => {
  test("opens as a named dialog, takes focus, and Escape gives it back", async () => {
    render(
      <Popover label="Model details" trigger={<Button>Model</Button>}>
        <Button>Copy name</Button>
      </Popover>,
    );
    const trigger = screen.getByRole("button", { name: "Model" });
    trigger.focus();

    // A native button turns Enter into a click; jsdom does not.
    trigger.click();
    const copy = await screen.findByRole("button", { name: "Copy name" });
    expect(screen.getByRole("dialog", { name: "Model details" })).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(copy));
    press("Escape");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
