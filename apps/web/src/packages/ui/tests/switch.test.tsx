import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { Switch } from "../index.ts";
import { inEveryTheme } from "./themes.ts";

function Pause() {
  const [on, setOn] = useState(true);
  return <Switch label="Pause morning brief" checked={on} onCheckedChange={setOn} />;
}

inEveryTheme(() => {
  test("is a named switch that turns off and on", () => {
    render(<Pause />);
    const name = "Pause morning brief";

    fireEvent.click(screen.getByRole("switch", { name, checked: true }));
    fireEvent.click(screen.getByRole("switch", { name, checked: false }));

    expect(screen.getByRole("switch", { name, checked: true })).toBeDefined();
  });

  test("does nothing while disabled", () => {
    const onCheckedChange = vi.fn();
    render(<Switch label="Pause" checked={false} onCheckedChange={onCheckedChange} disabled />);

    fireEvent.click(screen.getByRole("switch", { name: "Pause" }));

    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
