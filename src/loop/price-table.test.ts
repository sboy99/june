import { expect, test } from "bun:test";

import { PriceTable } from "./price-table.ts";

test("cost is input and output tokens at their per-million prices", () => {
  const table = new PriceTable({ m: { inputPerMillion: 2, outputPerMillion: 10 } }, () => {});
  expect(table.costUsd("m", { inputTokens: 1_000_000, outputTokens: 500_000 })).toBe(7);
});

test("an unknown model costs zero and is logged exactly once", () => {
  const logged: string[] = [];
  const table = new PriceTable({}, (message) => logged.push(message));

  const costs = [1, 2, 3].map(() =>
    table.costUsd("mystery", { inputTokens: 1000, outputTokens: 1000 }),
  );

  expect(costs).toEqual([0, 0, 0]);
  expect(logged).toHaveLength(1);
  expect(logged[0]).toContain("mystery");
});

test("each unknown model is logged once", () => {
  const logged: string[] = [];
  const table = new PriceTable({}, (message) => logged.push(message));
  table.costUsd("a", { inputTokens: 1, outputTokens: 1 });
  table.costUsd("b", { inputTokens: 1, outputTokens: 1 });
  table.costUsd("a", { inputTokens: 1, outputTokens: 1 });
  expect(logged).toHaveLength(2);
});
