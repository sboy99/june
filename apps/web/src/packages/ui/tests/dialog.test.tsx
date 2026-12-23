import { render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, test } from "vitest";
import { Button, Dialog, Menu, MenuItem } from "../index.ts";
import { press } from "./keys.ts";
import { inEveryTheme } from "./themes.ts";

function DeleteSchedule() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Delete brief</Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Delete morning brief?"
        description="Past runs stay in the log."
      >
        <Button onClick={() => setOpen(false)}>Leave it</Button>
        <Button variant="danger" onClick={() => setOpen(false)}>
          Delete
        </Button>
      </Dialog>
    </>
  );
}

function DeleteFromMenu() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu trigger={<Button>More</Button>}>
        <MenuItem onSelect={() => setOpen(true)}>Delete</MenuItem>
      </Menu>
      <Dialog open={open} onOpenChange={setOpen} title="Delete morning brief?">
        <Button onClick={() => setOpen(false)}>Leave it</Button>
      </Dialog>
    </>
  );
}

const opener = () => screen.getByRole("button", { name: "Delete brief" });
const focused = (element: () => HTMLElement) =>
  waitFor(() => expect(document.activeElement).toBe(element()));
const leave = () => screen.getByRole("button", { name: "Leave it" });

async function open() {
  opener().focus();
  opener().click();
  await screen.findByRole("dialog");
  await focused(leave);
}

inEveryTheme(() => {
  test("is named and described, and starts on the safe choice", async () => {
    render(<DeleteSchedule />);

    await open();

    const dialog = screen.getByRole("dialog", { name: "Delete morning brief?" });
    const describedBy = dialog.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describedBy)?.textContent).toBe("Past runs stay in the log.");
  });

  test("Escape closes it and returns focus to what opened it", async () => {
    render(<DeleteSchedule />);
    await open();

    press("Escape");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await focused(opener);
  });

  test("closing from a button returns focus too", async () => {
    render(<DeleteSchedule />);
    await open();

    leave().click();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await focused(opener);
  });

  test("opened from a menu item, returns focus to the menu's trigger", async () => {
    render(<DeleteFromMenu />);
    const more = screen.getByRole("button", { name: "More" });
    more.focus();
    press("Enter");
    await focused(() => screen.getByRole("menuitem", { name: "Delete" }));
    press("Enter");
    await focused(leave);

    press("Escape");

    await focused(() => more);
  });
});
