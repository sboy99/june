import { expect, test } from "bun:test";
import { contextBudget, contextBudgetAttributes, estimateToolSpecsTokens, withToolTokens } from "./context-budget.ts";

test("a component that is not given counts 0 and the total sums every component", () => {
  const budget = contextBudget({ soul: 3, history: 10, user_message: 2 });

  expect(budget.tokens).toEqual({
    soul: 3,
    tone: 0,
    session_summary: 0,
    history: 10,
    skill: 0,
    memories: 0,
    tools: 0,
    user_message: 2,
  });
  expect(budget.totalTokens).toBe(15);
});

test("adding the tool tokens returns a new budget and leaves the original unchanged", () => {
  const built = contextBudget({ soul: 3 });

  const sent = withToolTokens(built, 7);

  expect(sent.tokens.tools).toBe(7);
  expect(sent.totalTokens).toBe(10);
  expect(built.tokens.tools).toBe(0);
  expect(built.totalTokens).toBe(3);
});

test("span attributes carry one context.tokens.<component> per component and the total, zeros included", () => {
  const attributes = contextBudgetAttributes(contextBudget({ soul: 3, tools: 4 }));

  expect(attributes).toEqual({
    "context.tokens.soul": 3,
    "context.tokens.tone": 0,
    "context.tokens.session_summary": 0,
    "context.tokens.history": 0,
    "context.tokens.skill": 0,
    "context.tokens.memories": 0,
    "context.tokens.tools": 4,
    "context.tokens.user_message": 0,
    "context.tokens.total": 7,
  });
});

test("tool definitions are estimated from their JSON with the chars/4 rule, and no tools cost nothing", () => {
  const spec = { name: "x", description: "", parameters: {} };
  // {"name":"x","description":"","parameters":{}} is 45 chars; the array adds 2 → 47 chars → 12 tokens.

  expect(estimateToolSpecsTokens([spec])).toBe(12);
  expect(estimateToolSpecsTokens([])).toBe(0);
});
