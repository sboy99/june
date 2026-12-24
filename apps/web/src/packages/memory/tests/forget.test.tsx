import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { JuneClient } from "../../api/client.ts";
import { MemoryView } from "../index.ts";
import { keys, renderMemory } from "./load.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The view on its loaded memories, on fake timers, and the ids that were deleted. */
async function open(fail = false) {
  const deleted: string[] = [];
  const view = renderMemory(<MemoryView />, {
    client: (fake): JuneClient => ({
      ...fake,
      memory: {
        ...fake.memory,
        forget: async (id) => {
          if (fail) throw new Error("down");
          deleted.push(id);
          await fake.memory.forget(id);
        },
      },
    }),
  });
  await screen.findByRole("list", { name: "Memories" });
  vi.useFakeTimers();
  return { ...view, deleted };
}

const forget = async (key: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Forget ${key}` }));
  await wait(0);
};

const undo = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await wait(0);
};

const undoButton = () => screen.queryByRole("button", { name: "Undo" });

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
  await undo();
  await wait(5000);

  expect(keys()[0]).toBe("mara");
  expect((await june.memory.list())[0]?.id).toBe("mara");
  expect(deleted).toEqual([]);
  expect(undoButton()).toBeNull();
});

test("keeps an Undo for each forget that is still waiting, newest first", async () => {
  const { deleted } = await open();

  await forget("mara");
  await forget("you");
  expect(screen.getByText("Forgot you.")).toBeDefined();

  await undo();
  expect(keys()).toContain("you");
  expect(screen.getByText("Forgot mara.")).toBeDefined();
  await undo();

  expect(keys()).toContain("mara");
  await wait(5000);
  expect(deleted).toEqual([]);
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

  expect(keys()[0]).toBe("mara");
  expect(
    within(screen.getByRole("region", { name: "Memory" })).getByRole("alert").textContent,
  ).toBe("June didn't forget mara. Try again.");
});
