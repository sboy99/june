import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";
import { RightPanelIcon } from "../icons.ts";
import { Toggle } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

function ReportToggle() {
  const [open, setOpen] = useState(false);
  return (
    <Toggle label="Toggle field report" pressed={open} onPressedChange={setOpen}>
      <RightPanelIcon />
    </Toggle>
  );
}

inEveryTheme(() => {
  test("says whether it is pressed, and flips on each click", () => {
    render(<ReportToggle />);
    const name = "Toggle field report";

    fireEvent.click(screen.getByRole("button", { name, pressed: false }));
    fireEvent.click(screen.getByRole("button", { name, pressed: true }));

    expect(screen.getByRole("button", { name, pressed: false }).title).toBe(name);
  });
});
