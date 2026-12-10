import { expect, test } from "bun:test";

import { pickToolsets, type ToolsetCandidate } from "./pick-toolsets.ts";

const LIMITS = { threshold: 0.3, maxMatched: 3, budgetTokens: 1000 };
const c = (name: string, score: number, tokens = 100): ToolsetCandidate => ({
  name,
  score,
  tokens,
});

test("the pinned toolset is always offered, and nothing below the threshold is matched", () => {
  const picked = pickToolsets([c("files", 0), c("web", 0.29), c("exec", 0.1)], {
    ...LIMITS,
    kept: ["files"],
  });

  expect(picked).toEqual(["files"]);
});

test("toolsets above the threshold are added best first, up to the cap besides the kept ones", () => {
  const candidates = [c("files", 0), c("a", 0.4), c("b", 0.9), c("c", 0.5), c("d", 0.6)];

  const picked = pickToolsets(candidates, { ...LIMITS, kept: ["files"] });

  expect(picked).toEqual(["files", "b", "d", "c"]);
});

test("a matched toolset that does not fit the tool budget is skipped; a smaller one after it still fits", () => {
  const candidates = [c("files", 0, 300), c("big", 0.9, 800), c("small", 0.5, 200)];

  const picked = pickToolsets(candidates, { ...LIMITS, kept: ["files"] });

  expect(picked).toEqual(["files", "small"]);
});

test("a kept toolset is offered even over budget, but only if it is a candidate (inside the Grant)", () => {
  const picked = pickToolsets([c("files", 0, 2000), c("exec", 0.1, 50)], {
    ...LIMITS,
    kept: ["files", "exec", "web"],
  });

  expect(picked).toEqual(["files", "exec"]);
});
