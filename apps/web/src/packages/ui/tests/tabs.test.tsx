import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";
import { Tabs } from "../index.ts";
import { press } from "./keys.ts";
import { inEveryTheme } from "./themes.ts";

function Routes() {
  const [value, setValue] = useState("mall");
  return (
    <Tabs
      label="Chat contexts"
      value={value}
      onValueChange={setValue}
      tabs={[
        { value: "mall", label: "Mall → east gate", state: "live", panel: "Route 9 is shut." },
        { value: "depot", label: "Depot cache audit", panel: "Three routes cached." },
      ]}
    />
  );
}

const tab = (name: RegExp) => screen.getByRole("tab", { name });

inEveryTheme(() => {
  test("names the list, its tabs and the open panel", () => {
    render(<Routes />);

    expect(screen.getByRole("tablist", { name: "Chat contexts" })).toBeDefined();
    expect(tab(/Mall/).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: /Mall/ }).textContent).toBe("Route 9 is shut.");
    expect(tab(/Depot/).getAttribute("title")).toBe("Depot cache audit");
  });

  test("a tab's state is part of its name, in words", () => {
    render(<Routes />);

    // jsdom puts no space between the parts; a browser does, since they are flex items.
    expect(screen.getByRole("tab", { name: /^Mall → east gate ?June is working$/ })).toBeDefined();
  });

  test("a failed job is said in words too", () => {
    const tabs = [{ value: "tower", label: "Radio tower", state: "failed" }] as const;
    render(<Tabs label="Chats" value="tower" onValueChange={() => {}} tabs={tabs} />);

    expect(screen.getByRole("img", { name: "A job failed" })).toBeDefined();
  });

  test("an idle tab has no dot", () => {
    render(<Routes />);

    expect(within(tab(/Depot/)).queryByRole("img", { hidden: true })).toBeNull();
    expect(tab(/Depot/).querySelectorAll("span")).toHaveLength(1);
  });

  test("arrows move to the next tab and open it", async () => {
    render(<Routes />);
    tab(/Mall/).focus();

    press("ArrowRight");

    await waitFor(() => expect(document.activeElement).toBe(tab(/Depot/)));
    expect(tab(/Depot/).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: /Depot/ }).textContent).toBe(
      "Three routes cached.",
    );
  });

  test("a click opens a tab", () => {
    render(<Routes />);

    fireEvent.mouseDown(tab(/Depot/), { button: 0 });

    expect(tab(/Depot/).getAttribute("aria-selected")).toBe("true");
  });
});
