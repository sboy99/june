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

/** A call June asks about, and the user approves. */
export const APPROVED_TURN = {
  message: "show me what you have learned",
  calls: [
    {
      tool: "skill_manage",
      args: { action: "list" },
      gate2: "ask",
      ok: true,
      output: "No Skills.",
    },
  ],
  reply: "Nothing learned yet.",
} as const satisfies FakeTurn;

/** A call June asks about, and the user denies: its `ok` and `output` are what it would have been. */
export const DENIED_TURN = {
  message: "drop the old schedule",
  calls: [
    {
      tool: "cronjob",
      args: { action: "delete", id: "no-such-schedule" },
      gate2: "ask",
      ok: false,
      output: "No Schedule with id no-such-schedule.",
    },
  ],
  reply: "I left it where it was.",
} as const satisfies FakeTurn;

/** A call June's Policy refuses, without asking. */
export const REFUSED_TURN = {
  message: "write over the password file",
  calls: [
    {
      tool: "files.write",
      args: { path: "/etc/passwd", content: "x" },
      gate2: "deny",
      ok: false,
      output: "Denied by policy: tool call matches a hard-deny pattern. The call was not run.",
    },
  ],
  reply: "I will not touch that file.",
} as const satisfies FakeTurn;

export const SCRIPTED_TURNS: readonly FakeTurn[] = [
  TOOL_TURN,
  APPROVED_TURN,
  DENIED_TURN,
  REFUSED_TURN,
];
