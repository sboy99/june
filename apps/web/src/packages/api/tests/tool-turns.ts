import type { FakeTurn } from "../fake.ts";

/**
 * The Turns both adapters are scripted with: the fake runs them as they are, and the API's model is
 * made to ask for the same calls. An `output` is what June's Tool answers to those arguments.
 */
export const TOOL_TURN = {
  message: "hand this on, then read the ledger",
  calls: [
    {
      tool: "delegate_task",
      args: { task: "count the ledger" },
      gate2: "allow",
      ok: true,
      // The sub-agent's answer: the offline model's canned reply.
      output: "Offline mode: this is a canned reply from the fake model.",
    },
    {
      tool: "files.read",
      args: {},
      gate2: "allow",
      ok: false,
      output:
        "Invalid arguments for files.read: path: Invalid input: expected string, received undefined",
    },
  ],
  reply: "The ledger would not open.",
} as const satisfies FakeTurn;

export const SCRIPTED_TURNS: readonly FakeTurn[] = [TOOL_TURN];
