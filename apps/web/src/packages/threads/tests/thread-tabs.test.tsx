import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { loadThreads, selectedTab, tabNames } from "./load.tsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const SORTED = ["Mall to east gate", "Kessel tap", "Depot audit", "Radio tower"];

async function open(options?: Parameters<typeof loadThreads>[0]) {
  const onOpen = vi.fn();
  const threads = await loadThreads(options);
  const view = threads.render(<threads.ThreadTabs onOpen={onOpen} />);
  await screen.findAllByRole("tab");
  return { ...view, onOpen };
}

const click = (name: RegExp) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
const close = (title: string) => fireEvent.click(screen.getByTitle(`Close ${title}`));

test("shows every thread as a tab, last activity first, the newest one open", async () => {
  await open();

  expect(tabNames()).toEqual(SORTED);
  expect(selectedTab()).toBe("Mall to east gate");
});

test("puts a dot on the live thread and the one with a failed job", async () => {
  await open();
  const dot = (tab: RegExp) =>
    within(screen.getByRole("tab", { name: tab }))
      .queryByRole("img")
      ?.getAttribute("aria-label");

  expect(dot(/Mall/)).toBe("June is working");
  expect(dot(/Radio/)).toBe("A job failed");
  expect(dot(/Kessel/)).toBeUndefined();
});

test("says live, not failed, of a thread that is both", async () => {
  await open({ threads: [{ id: "a", title: "Both", live: true, failed: true }] });

  expect(screen.getByRole("img").getAttribute("aria-label")).toBe("June is working");
});

test("opens a clicked tab and says so", async () => {
  const { onOpen } = await open();

  click(/Depot/);

  expect(selectedTab()).toBe("Depot audit");
  expect(onOpen).toHaveBeenCalled();
});

test("keeps the open tab across a reload", async () => {
  const first = await open();
  click(/Depot/);
  first.unmount();

  await open();

  expect(selectedTab()).toBe("Depot audit");
});

test("falls back to the first tab when the saved one is gone", async () => {
  const first = await open();
  click(/Depot/);
  first.unmount();

  await open({ threads: [{ id: "other", title: "Elsewhere" }] });

  expect(selectedTab()).toBe("Elsewhere");
});

test("closes a tab and brings it back with Undo", async () => {
  await open();

  close("Kessel tap");

  expect(tabNames()).toEqual(["Mall to east gate", "Depot audit", "Radio tower"]);
  expect(screen.getByText("Closed Kessel tap.")).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Undo" }));

  expect(tabNames()).toEqual(SORTED);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

const undo = () => fireEvent.click(screen.getByRole("button", { name: "Undo" }));

test("opens the closed tab again when Undo brings back the one that was open", async () => {
  await open();
  click(/Depot/);
  close("Depot audit");

  undo();

  expect(selectedTab()).toBe("Depot audit");
});

test("leaves the open tab alone when Undo brings back another", async () => {
  await open();
  click(/Depot/);
  close("Mall to east gate");

  undo();

  expect(selectedTab()).toBe("Depot audit");
});

test("still undoes the first close after a second one, newest first", async () => {
  await open();
  close("Kessel tap");
  close("Radio tower");

  undo();
  expect(screen.getByText("Closed Kessel tap.")).toBeDefined();
  expect(tabNames()).toEqual(["Mall to east gate", "Depot audit", "Radio tower"]);

  undo();
  expect(tabNames()).toEqual(SORTED);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

test("keeps Undo when the last tab then refuses to close", async () => {
  await open({
    threads: [
      { id: "a", title: "A" },
      { id: "b", title: "B" },
    ],
  });
  close("A");
  close("B");
  expect(screen.getByText("Last route stays open.")).toBeDefined();

  undo();

  expect(tabNames()).toHaveLength(2);
});

/** More than one page of the list, thread 1 the oldest. */
const many = Array.from({ length: 120 }, (_, index) => ({
  id: `t${index + 1}`,
  title: `Thread ${index + 1}`,
  messages: [
    {
      role: "user" as const,
      content: "hello",
      createdAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    },
  ],
}));

test("lists threads beyond the first page, and keeps one of them open across a reload", async () => {
  const first = await open({ threads: many });
  expect(tabNames()).toHaveLength(120);
  click(/^Thread 1$/);
  first.unmount();

  await open({ threads: many });

  expect(selectedTab()).toBe("Thread 1");
});

test("opens the neighbour of the open tab when it closes", async () => {
  await open();
  click(/Depot/);

  close("Depot audit");

  expect(selectedTab()).toBe("Kessel tap");
});

test("leaves the open tab alone when another closes", async () => {
  await open();
  click(/Depot/);

  close("Mall to east gate");

  expect(selectedTab()).toBe("Depot audit");
});

test("keeps a closed tab closed across a reload", async () => {
  const first = await open();
  close("Kessel tap");
  first.unmount();

  await open();

  expect(tabNames()).not.toContain("Kessel tap");
});

test("keeps the last tab open and says why", async () => {
  await open({ threads: [{ id: "only", title: "Only one" }] });

  close("Only one");

  expect(tabNames()).toEqual(["Only one"]);
  expect(screen.getByText("Last route stays open.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

test("starts a new route and opens it", async () => {
  const { onOpen } = await open();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "New route" }));
  });

  await waitFor(() => expect(selectedTab()).toBe("Untitled"));
  expect(tabNames()).toHaveLength(5);
  expect(onOpen).toHaveBeenCalled();
});

test("says so when a new route cannot be made", async () => {
  await open({
    client: (fake) => ({
      ...fake,
      threads: { ...fake.threads, create: () => Promise.reject(new Error("offline")) },
    }),
  });

  fireEvent.click(screen.getByRole("button", { name: "New route" }));

  expect(await screen.findByText("No new route. Try again.")).toBeDefined();
  expect(selectedTab()).toBe("Mall to east gate");
});
