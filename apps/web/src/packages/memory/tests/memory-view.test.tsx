import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { MemoryView } from "../index.ts";
import { keys, renderMemory, rows } from "./load.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const loaded = () => screen.findByRole("list", { name: "Memories" });

const type = (text: string) =>
  fireEvent.change(screen.getByRole("searchbox", { name: "Search memories" }), {
    target: { value: text },
  });

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const pick = (kind: string) => fireEvent.click(screen.getByRole("button", { name: kind }));

test("lists every memory as key, value, kind and age, importance then recency", async () => {
  renderMemory(<MemoryView />);

  await screen.findByRole("list", { name: "Memories" });

  expect(rows()).toEqual([
    ["mara", "left ankle, day 3 · semantic", "", "30m", "Forget"],
    ["overpass", "choir rooted · episodic", "", "15m", "Forget"],
    ["", "The east gate opens at dusk · semantic", "", "2m", "Forget"],
    ["kessel st", "water tap works · semantic", "", "2d", "Forget"],
    ["you", "walk point · semantic", "", "6d", "Forget"],
    ["depot cache", "3 routes · episodic", "", "3h", "Forget"],
  ]);
  expect(screen.getAllByRole("img", { name: /^Importance/ })[0]?.getAttribute("aria-label")).toBe(
    "Importance 0.9",
  );
  expect(screen.getByRole("heading", { name: "What June remembers" })).toBeDefined();
  expect(screen.getByText("6 memories", { exact: false })).toBeDefined();
});

test("narrows the list to what is typed, 100 ms after the typing stops", async () => {
  renderMemory(<MemoryView />);
  await loaded();
  vi.useFakeTimers();

  type("GATE");
  await wait(99);
  expect(keys()).toHaveLength(6);
  await wait(1);

  expect(rows().map(([, value]) => value)).toEqual(["The east gate opens at dusk · semantic"]);
});

test.each([
  ["mara ankle", []],
  ["mara left", ["mara"]],
  ["mara: left", ["mara"]],
  ["kessel", ["kessel st"]],
])("finds %j in the key and value as shown", async (query, found) => {
  renderMemory(<MemoryView />);
  await loaded();
  vi.useFakeTimers();

  type(query);
  await wait(100);

  expect(
    screen.queryAllByRole("listitem").map((row) => row.firstElementChild?.textContent),
  ).toEqual(found);
});

test("filters by kind, together with the search", async () => {
  renderMemory(<MemoryView />);
  await loaded();

  pick("episodic");
  expect(keys()).toEqual(["overpass", "depot cache"]);
  expect(screen.getByRole("button", { name: "episodic" }).getAttribute("aria-pressed")).toBe(
    "true",
  );

  pick("semantic");
  expect(keys()).toEqual(["mara", "", "kessel st", "you"]);

  vi.useFakeTimers();
  type("you");
  await wait(100);
  expect(keys()).toEqual(["you"]);

  pick("all");
  expect(keys()).toEqual(["you"]);
});

test("says so when nothing matches", async () => {
  renderMemory(<MemoryView />);
  await loaded();
  vi.useFakeTimers();

  type("radio");
  await wait(100);

  expect(screen.getByText("Nothing matches.")).toBeDefined();
  expect(screen.queryByRole("list", { name: "Memories" })).toBeNull();
});

test("says June remembers nothing on a clean slate", async () => {
  renderMemory(<MemoryView />, { memories: [] });

  expect(await screen.findByText("June remembers nothing. Clean slate.")).toBeDefined();
  expect(screen.getByText("0 memories", { exact: false })).toBeDefined();
});

test("says the memories did not load, and reads them again on Retry", async () => {
  let fails = true;
  renderMemory(<MemoryView />, {
    client: (fake) => ({
      ...fake,
      memory: {
        ...fake.memory,
        list: (query) => (fails ? Promise.reject(new Error("down")) : fake.memory.list(query)),
      },
    }),
  });
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Memories didn't load. Retry to read them.",
  );

  fails = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));

  await loaded();
  expect(keys()).toHaveLength(6);
});
