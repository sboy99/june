import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Toast } from "../index.ts";
import { press } from "./keys.ts";
import { inEveryTheme } from "./themes.ts";

function Forget({ onUndo }: { onUndo?: () => void }) {
  const [toast, setToast] = useState({ id: 0, message: "", open: false });
  const show = (message: string) => setToast(({ id }) => ({ id: id + 1, message, open: true }));
  return (
    <>
      <button type="button" onClick={() => show("Forgot mara.")}>
        Forget mara
      </button>
      <button type="button" onClick={() => show("Forgot overpass.")}>
        Forget overpass
      </button>
      <Toast
        toastId={toast.id}
        open={toast.open}
        onOpenChange={(open) => setToast((shown) => ({ ...shown, open }))}
        message={toast.message}
        {...(onUndo ? { onUndo } : {})}
      />
    </>
  );
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const undo = () => screen.queryByRole("button", { name: "Undo" });

inEveryTheme(() => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("shows the message and announces it", () => {
    render(<Forget />);

    click("Forget mara");
    wait(100);

    expect(screen.getByRole("status").textContent).toContain("Forgot mara.");
    expect(undo()).toBeNull();
  });

  test("Undo runs once and closes the toast", () => {
    const onUndo = vi.fn();
    render(<Forget onUndo={onUndo} />);
    click("Forget mara");

    click("Undo");

    expect(onUndo).toHaveBeenCalledOnce();
    expect(undo()).toBeNull();
  });

  test("closes itself after five seconds, without undoing", () => {
    const onUndo = vi.fn();
    render(<Forget onUndo={onUndo} />);
    click("Forget mara");

    wait(4900);
    expect(undo()).not.toBeNull();
    wait(200);

    expect(undo()).toBeNull();
    expect(onUndo).not.toHaveBeenCalled();
  });

  test("a new message gets its own five seconds", () => {
    render(<Forget onUndo={() => {}} />);
    click("Forget mara");
    wait(4000);

    click("Forget overpass");
    wait(4000);

    expect(undo()).not.toBeNull();
  });

  test("the same words again get their own five seconds too", () => {
    render(<Forget onUndo={() => {}} />);
    click("Forget mara");
    wait(4000);

    click("Forget mara");
    wait(4000);

    expect(undo()).not.toBeNull();
  });

  test("F8 reaches it from the keyboard and Escape dismisses it", () => {
    render(<Forget onUndo={() => {}} />);
    click("Forget mara");

    fireEvent.keyDown(document, { key: "F8", code: "F8" });
    expect(document.activeElement?.contains(undo())).toBe(true);
    (undo() as HTMLElement).focus();
    press("Escape");

    expect(undo()).toBeNull();
  });
});
