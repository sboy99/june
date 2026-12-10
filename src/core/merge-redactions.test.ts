import { expect, test } from "bun:test";

import { mergeRedactions } from "./merge-redactions.ts";

test("sums counts per kind across batches, keeping first-seen order", () => {
  const merged = mergeRedactions([
    [{ kind: "email", count: 1 }],
    [
      { kind: "phone", count: 2 },
      { kind: "email", count: 3 },
    ],
  ]);

  expect(merged).toEqual([
    { kind: "email", count: 4 },
    { kind: "phone", count: 2 },
  ]);
});

test("returns an empty list when there are no batches", () => {
  expect(mergeRedactions([])).toEqual([]);
});
