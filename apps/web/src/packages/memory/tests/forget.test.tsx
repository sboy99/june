import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { MemoryView } from "../index.ts";
import { ForgetNotices } from "../notices.ts";
import { keys, renderMemory } from "./load.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The view on its loaded memories, on fake timers, and the ids that were deleted. */
async function open(fail = false, hang = false) {
  const deleted: string[] = [];
  const view = renderMemory(
    <>
      <MemoryView />
      <ForgetNotices />
    </>,
    {
      client: (fake): JuneClient => ({
        ...fake,
        memory: {
          ...fake.memory,
          forget: async (id) => {
            if (fail) throw new Error("down");
            deleted.push(id);
            if (hang) await new Promise(() => {});
            await fake.memory.forget(id);
          },
        },
      }),
    },
  );
  await screen.findByRole("list", { name: "Memories" });
  vi.useFakeTimers();
  return { ...view, deleted };
}

const forget = async (key: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Forget ${key}` }));
  await wait(0);
};

const undo = async (key: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Undo forgetting ${key}` }));
  await wait(0);
};

const undoButton = () => screen.queryByRole("button", { name: /^Undo/ });

test("forgets in one click, and deletes once the Undo has gone", async () => {
  const { deleted } = await open();

  await forget("mara");

  expect(keys()).not.toContain("mara");
  expect(screen.getByText("5 memories", { exact: false })).toBeDefined();
  expect(screen.getByText("Forgot mara.")).toBeDefined();
  expect(deleted).toEqual([]);
  await wait(5000);
  expect(deleted).toEqual(["mara"]);
  expect(undoButton()).toBeNull();
});

test("brings the same memory back on Undo, and deletes nothing", async () => {
  const { june, deleted } = await open();

  await forget("mara");
  await wait(4000);
  await undo("mara");
  await wait(5000);

  expect(keys()[0]).toBe("mara");
  expect((await june.memory.list())[0]?.id).toBe("mara");
  expect(deleted).toEqual([]);
  expect(undoButton()).toBeNull();
});

test("gives every waiting forget its own Undo", async () => {
  const { deleted } = await open();

  await forget("mara");
  await forget("you");
  await undo("mara");

  expect(keys()).toContain("mara");
  expect(screen.getByText("Forgot you.")).toBeDefined();
  await wait(5000);
  expect(deleted).toEqual(["you"]);
});

test("takes the Undo away once the delete is on its way", async () => {
  const { deleted } = await open(false, true);

  await forget("mara");
  await wait(5000);

  expect(deleted).toEqual(["mara"]);
  expect(undoButton()).toBeNull();
});

test("takes the Undo away when a message sends the delete early", async () => {
  const { june } = await open(false, true);

  await forget("mara");
  void june.messages.send("thread" as never, { text: "hi" });
  await wait(0);

  expect(undoButton()).toBeNull();
});

test("keeps the Undo when the view is left", async () => {
  const { show, deleted } = await open();

  await forget("mara");
  show(<ForgetNotices />);
  await undo("mara");
  await wait(5000);

  expect(deleted).toEqual([]);
});

test("says a forget failed, even after the view was left", async () => {
  const { show } = await open(true);

  await forget("mara");
  show(<ForgetNotices />);
  await wait(5000);

  expect(screen.getByRole("alert").textContent).toContain("June didn't forget mara. Try again.");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("names a memory without a key by what it holds", async () => {
  await open();

  await forget("The east gate opens at dusk");

  expect(screen.getByText("Forgot The east gate opens at dusk.")).toBeDefined();
});

test("shows the memory again, and says so, when the delete fails", async () => {
  await open(true);

  await forget("mara");
  await wait(5000);
  // The list is read again on a later tick.
  await wait(1);

  expect(keys()[0]).toBe("mara");
  expect(screen.getByRole("alert").textContent).toContain("June didn't forget mara. Try again.");
});

/** The view on a list that stops answering once `stall` is called, as on a slow line. */
async function openStalling() {
  let stalled = false;
  const view = renderMemory(
    <>
      <MemoryView />
      <ForgetNotices />
    </>,
    {
      client: (fake): JuneClient => ({
        ...fake,
        memory: {
          ...fake.memory,
          list: (query) => (stalled ? new Promise(() => {}) : fake.memory.list(query)),
        },
      }),
    },
  );
  await screen.findByRole("list", { name: "Memories" });
  vi.useFakeTimers();
  return {
    ...view,
    stall: () => {
      stalled = true;
    },
  };
}

test("takes the row away at once, and puts it back on Undo, before the list answers", async () => {
  const { stall } = await openStalling();
  stall();

  await forget("mara");
  expect(keys()).not.toContain("mara");
  expect(screen.queryByRole("button", { name: "Forget mara" })).toBeNull();

  await undo("mara");
  expect(keys()).toContain("mara");
});

test("keeps a forgotten row away while the list is still the old one", async () => {
  const { stall } = await openStalling();
  stall();

  await forget("mara");
  await wait(5000);

  expect(keys()).not.toContain("mara");
});

test("puts the row back when the forget fails", async () => {
  await open(true);

  await forget("mara");
  await wait(5000);
  // The list is read again after the failure.
  await wait(100);

  expect(keys()).toContain("mara");
});

test("moves focus to the Undo of the row that was forgotten", async () => {
  await open();
  screen.getByRole("button", { name: "Forget mara" }).focus();

  await forget("mara");

  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo forgetting mara" }));
});
