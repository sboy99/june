import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { MemoryPeek } from "../peek.ts";
import { renderMemory } from "./load.tsx";

afterEach(cleanup);

const peeked = () =>
  within(screen.getByRole("list", { name: "What June remembers" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);

test("shows the five newest memories, newest first", async () => {
  renderMemory(<MemoryPeek />);

  await screen.findByRole("list", { name: "What June remembers" });

  expect(peeked()).toEqual([
    "The east gate opens at dusk",
    "overpass choir rooted",
    "mara left ankle, day 3",
    "depot cache 3 routes",
    "kessel st water tap works",
  ]);
  expect(screen.getByText("Secrets are never stored.")).toBeDefined();
});

test("says nothing is remembered yet", async () => {
  renderMemory(<MemoryPeek />, { memories: [] });

  expect(await screen.findByText("Nothing yet.")).toBeDefined();
});

test("says the memories did not load", async () => {
  renderMemory(<MemoryPeek />, {
    client: (fake) => ({
      ...fake,
      memory: { ...fake.memory, list: () => Promise.reject(new Error("down")) },
    }),
  });

  expect((await screen.findByRole("alert")).textContent).toBe(
    "Memories didn't load. Retry to read them.",
  );
});
