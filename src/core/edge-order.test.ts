import { expect, test } from "bun:test";

import { edgeOrder } from "./edge-order.ts";

const item = (name: string, score: number) => ({ name, score });
const names = (items: readonly { name: string }[]) => items.map((i) => i.name).join("");
const byScore = (i: { score: number }) => i.score;

test("puts the best first, the second-best last and the weakest in the centre", () => {
  const items = [item("A", 0.95), item("B", 0.6), item("C", 0.2), item("D", 0.8), item("E", 0.5)];

  expect(names(edgeOrder(items, byScore))).toBe("ABCED");
});

test("keeps two or fewer items best first", () => {
  expect(names(edgeOrder([item("L", 0.1), item("H", 0.9)], byScore))).toBe("HL");
  expect(names(edgeOrder([item("only", 0.1)], byScore))).toBe("only");
  expect(edgeOrder([], byScore)).toEqual([]);
});

test("does not change the input", () => {
  const items = [item("A", 0.1), item("B", 0.9), item("C", 0.5)];

  edgeOrder(items, byScore);

  expect(names(items)).toBe("ABC");
});

test("keeps input order among equal scores", () => {
  const items = [item("A", 1), item("B", 1), item("C", 1), item("D", 1)];

  expect(names(edgeOrder(items, byScore))).toBe("ACDB");
});
