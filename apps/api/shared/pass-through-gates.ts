import type { TurnGates } from "../sessions/turns/index.ts";

/**
 * No guardrails: content passes through untouched. For tests and evals only; production code
 * builds its Gates with `createGates`, and `createHonoApp` requires them to be passed explicitly.
 */
export const passThroughGates: TurnGates = {
  input: async (content) => ({ action: "allow", text: content, redactions: [] }),
  reply: (stream) => stream,
};
