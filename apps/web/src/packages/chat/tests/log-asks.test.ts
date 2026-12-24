import type { ApprovalId } from "@june/contracts/ids";
import { expect, test } from "vitest";
import { type ThreadLogInput, threadLog } from "../log.ts";
import { at, june, line, ran, turn, you } from "./log-fixtures.ts";

type Approval = NonNullable<ThreadLogInput["approvals"]>[number];
type Answers = NonNullable<ThreadLogInput["answers"]>;

const id = "p1" as ApprovalId;

const approval = (more?: Partial<Approval>): Approval => ({
  id,
  sessionId: "s1" as Approval["sessionId"],
  callId: "a" as Approval["callId"],
  tool: "files.delete",
  args: {},
  status: "pending",
  createdAt: at(32),
  ...more,
});

/** The call `approval()` asks about, as June stored it before any answer. */
const asked = ran("a", { verdict: "ask", ok: null, output: null });
const stored = [you("m30", "Go.", { toolCalls: [ran("b")] }), june("m31", "May I?")];
const withAsked = [...stored.slice(0, 1), june("m31", "May I?", { toolCalls: [asked] })];

/** A row in one line, and how an ask on a tool row was answered. */
const lines = (input: Partial<ThreadLogInput>) =>
  threadLog({ messages: [], turns: [], ...input }).rows.map((row) => {
    if (row.type !== "tools") return line(row);
    const calls = row.steps.map(({ call }) =>
      call.answer ? `${call.callId}=${call.answer}` : call.callId,
    );
    return `tools ${calls.join(" ")}`;
  });

type Case = readonly [name: string, input: Partial<ThreadLogInput>, rows: readonly string[]];

const given = (answer: "approve" | "deny"): Answers => ({ [id]: { answer } });

const cases: readonly Case[] = [
  [
    "stands an open ask beside its call",
    { messages: withAsked, approvals: [approval()] },
    ["you: Go.", "tools b", "june: May I?", "ask a"],
  ],
  [
    "stands it beside the call of a live Turn",
    {
      turns: [turn({ status: "streaming", calls: [{ ...asked, approvalId: id, running: true }] })],
    },
    ["you: Now?", "ask a"],
  ],
  [
    "keeps an answer given here while June's list still says pending",
    { messages: withAsked, approvals: [approval()], answers: given("approve") },
    ["you: Go.", "tools b", "june: May I?", "tools a=approve"],
  ],
  [
    "keeps the answer once the list reloads",
    { messages: withAsked, approvals: [approval({ status: "denied" })] },
    ["you: Go.", "tools b", "june: May I?", "tools a=deny"],
  ],
  [
    "takes June's word over what was answered here",
    {
      messages: withAsked,
      approvals: [approval({ status: "denied" })],
      answers: given("approve"),
    },
    ["you: Go.", "tools b", "june: May I?", "tools a=deny"],
  ],
  [
    "shows an open ask of a Turn the log does not hold, at the end",
    { messages: stored, approvals: [approval()] },
    ["you: Go.", "tools b", "june: May I?", "ask a"],
  ],
  [
    "keeps one answered since the newest message",
    { messages: stored, approvals: [approval({ status: "approved" })] },
    ["you: Go.", "tools b", "june: May I?", "tools a=approve"],
  ],
  [
    "drops one answered before it",
    { messages: stored, approvals: [approval({ status: "approved", createdAt: at(1) })] },
    ["you: Go.", "tools b", "june: May I?"],
  ],
  [
    "says an answer was lost",
    { approvals: [approval()], answers: { [id]: { lostAt: at(33) } } },
    ["ask a", "error: June didn't get your answer. Answer again."],
  ],
  [
    "not once June has it decided",
    { approvals: [approval({ status: "approved" })], answers: { [id]: { lostAt: at(33) } } },
    ["tools a=approve"],
  ],
];

test.each(cases)("an ask: %s", (_, input, rows) => expect(lines(input)).toEqual(rows));

test("points the lost answer's notice at its row", () => {
  const { notices } = threadLog({
    messages: [],
    turns: [],
    approvals: [approval()],
    answers: { [id]: { lostAt: at(33) } },
  });

  expect(notices).toEqual([{ kind: "error", rowKey: "p1-answer-lost", at: at(33) }]);
});
