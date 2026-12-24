import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { loadThreads, routes, selectedTab, tabNames } from "./load.tsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

async function open(options?: Parameters<typeof loadThreads>[0]) {
  const onOpen = vi.fn();
  const threads = await loadThreads(options);
  const view = threads.render(
    <>
      <threads.ThreadTabs />
      <threads.RoutesList onOpen={onOpen} />
    </>,
  );
  await screen.findByRole("list", { name: "Routes" });
  return { ...view, onOpen };
}

const row = (name: RegExp) => screen.getByRole("button", { name, current: false, hidden: false });

test("lists routes by last activity, with live, fail or age on the right", async () => {
  await open();

  expect(routes()).toEqual([
    ["Mall to east gate", "live"],
    ["Kessel tap", "3h"],
    ["Depot audit", "2d"],
    ["Radio tower", "fail"],
  ]);
});

test.each([
  [0, "now"],
  [5, "5m"],
])("says an activity %d minutes old is %j", async (minutes, age) => {
  const createdAt = new Date(Date.now() - minutes * 60_000).toISOString();

  await open({
    threads: [{ id: "a", title: "A", messages: [{ role: "user", content: "a", createdAt }] }],
  });

  expect(routes()).toEqual([["A", age]]);
});

test("marks the open route", async () => {
  await open();

  const current = screen.getByRole("button", { current: true });
  expect(current.textContent).toContain("Mall to east gate");
});

test("opens a picked route in the tabs too", async () => {
  const { onOpen } = await open();

  fireEvent.click(row(/Depot/));

  expect(selectedTab()).toBe("Depot audit");
  expect(screen.getByRole("button", { current: true }).textContent).toContain("Depot audit");
  expect(onOpen).toHaveBeenCalled();
});

test("reopens a closed tab when its route is picked", async () => {
  await open();
  fireEvent.click(screen.getByTitle("Close Kessel tap"));
  expect(routes()).toHaveLength(4);

  fireEvent.click(row(/Kessel/));

  expect(tabNames()).toContain("Kessel tap");
  expect(selectedTab()).toBe("Kessel tap");
});

test("starts a new route from the list", async () => {
  await open();

  await act(async () => {
    // The tabs have one too: this is the list's.
    fireEvent.click(screen.getByText("New route"));
  });

  await waitFor(() => expect(selectedTab()).toBe("Untitled"));
  expect(routes()[0]).toEqual(["Untitled", "now"]);
});

test("says it has none yet", async () => {
  const threads = await loadThreads({ threads: [] });
  threads.render(<threads.RoutesList />);

  expect(await screen.findByText("No routes yet.")).toBeDefined();
});

test("says the routes did not load, and tries again", async () => {
  let down = true;
  const threads = await loadThreads({
    client: (fake) => ({
      ...fake,
      threads: {
        ...fake.threads,
        list: (query) => (down ? Promise.reject(new Error("offline")) : fake.threads.list(query)),
      },
    }),
  });
  threads.render(<threads.RoutesList />);
  expect(await screen.findByText("Routes didn't load.")).toBeDefined();

  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  expect(await screen.findByRole("list", { name: "Routes" })).toBeDefined();
});
