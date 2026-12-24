import { expect, test } from "vitest";
import { type ThreadLogInput, threadLog } from "../log.ts";
import { at, failure, june, line, ran, running, turn, you } from "./log-fixtures.ts";

type Case = readonly [name: string, input: Partial<ThreadLogInput>, rows: readonly string[]];

const check = (_: string, input: Partial<ThreadLogInput>, rows: readonly string[]) =>
  expect(threadLog({ messages: [], turns: [], ...input }).rows.map(line)).toEqual(rows);

const storedRows: readonly Case[] = [
  [
    "keeps them oldest first",
    { messages: [you("m1", "Go."), june("m2", "Yes.")] },
    ["you: Go.", "june: Yes."],
  ],
  [
    "stands calls above a reply",
    { messages: [june("m1", "Done.", { toolCalls: [ran("a")] })] },
    ["tools a", "june: Done."],
  ],
  [
    "stands calls under what was asked, as one group with the next",
    {
      messages: [
        you("m1", "Go.", { toolCalls: [ran("a")] }),
        june("m2", "Done.", { toolCalls: [ran("b")] }),
      ],
    },
    ["you: Go.", "tools a b", "june: Done."],
  ],
  ["gives a reply with nothing to read no row", { messages: [june("m1", "")] }, []],
  [
    "keeps the calls of a reply with nothing to read",
    { messages: [june("m1", "", { toolCalls: [ran("a")] })] },
    ["tools a"],
  ],
  [
    "shows a reply that only says what June did",
    { messages: [june("m1", "", { diff: [{ kind: "did", text: "marked" }] })] },
    ["june: "],
  ],
  [
    "shows a warning and an error as rows of their own",
    { messages: [june("m1", "Choir.", { kind: "warn" }), june("m2", "Lost.", { kind: "error" })] },
    ["warn: Choir.", "error: Lost."],
  ],
];

test.each(storedRows)("stored messages: %s", check);

const thinkingRows: readonly Case[] = [
  ["from the send", { turns: [turn()] }, ["you: Now?", "june: (thinking)"]],
  [
    "not while a tool runs",
    { turns: [turn({ status: "streaming", calls: [running("a")] })] },
    ["you: Now?", "tools a"],
  ],
  [
    "again once it has run",
    { turns: [turn({ status: "streaming", calls: [ran("a")] })] },
    ["you: Now?", "tools a", "june: (thinking)"],
  ],
  [
    "not once there are words",
    { turns: [turn({ status: "streaming", reply: "We go." })] },
    ["you: Now?", "june: We go."],
  ],
  [
    "not once stopped, which leaves no reply row",
    { turns: [turn({ status: "stopped", failure })] },
    ["you: Now?", "error: The line dropped."],
  ],
  ["not once done with nothing to say", { turns: [turn({ status: "done" })] }, ["you: Now?"]],
];

test.each(thinkingRows)("a Turn thinks: %s", check);

/** The Turn `turn()` as June has stored it. */
const asSent = you("m30", "Now?");
const answered = june("m31", "We go.", { partial: false });

const mergedRows: readonly Case[] = [
  [
    "shows it once while the log holds only its message",
    { messages: [asSent], turns: [turn({ traceId: "t1", status: "streaming", reply: "We" })] },
    ["you: Now?", "june: We"],
  ],
  [
    "shows a done Turn until its reply is stored",
    { messages: [asSent], turns: [turn({ traceId: "t1", status: "done", reply: "We go." })] },
    ["you: Now?", "june: We go."],
  ],
  [
    "gives way to the stored reply",
    { messages: [asSent, answered], turns: [turn({ traceId: "t1", status: "done", reply: "We" })] },
    ["you: Now?", "june: We go."],
  ],
  [
    "gives way to a reply June finished though the line dropped",
    {
      messages: [asSent, answered],
      turns: [turn({ traceId: "t1", status: "failed", reply: "We", failure })],
    },
    ["you: Now?", "june: We go."],
  ],
  [
    "stands in for a reply stored in part",
    {
      messages: [asSent, june("m31", "We", { partial: true })],
      turns: [turn({ traceId: "t1", status: "failed", reply: "We g", failure })],
    },
    ["you: Now?", "june: We g", "error: The line dropped."],
  ],
  [
    "keeps one that ended short above what was stored since",
    {
      messages: [you("m40", "Later.", { traceId: "t2" })],
      turns: [turn({ status: "stopped", failure })],
    },
    ["you: Now?", "error: The line dropped.", "you: Later."],
  ],
  [
    "keeps one still under way at the end",
    { messages: [you("m40", "Later.", { traceId: "t2" })], turns: [turn()] },
    ["you: Later.", "you: Now?", "june: (thinking)"],
  ],
  [
    "puts a settled Turn's warnings after its messages",
    {
      messages: [asSent, answered, you("m40", "Later.", { traceId: "t2" })],
      turns: [
        turn({
          traceId: "t1",
          status: "done",
          reply: "We go.",
          warnings: [{ message: "Weepers.", at: at(31) }],
        }),
      ],
    },
    ["you: Now?", "june: We go.", "warn: Weepers.", "you: Later."],
  ],
  [
    "shows a warning once when the log holds it too",
    {
      messages: [asSent, answered, june("m32", "Weepers.", { kind: "warn" })],
      turns: [
        turn({
          traceId: "t1",
          status: "done",
          reply: "We go.",
          warnings: [{ message: "Weepers.", at: at(31) }],
        }),
      ],
    },
    ["you: Now?", "june: We go.", "warn: Weepers."],
  ],
  [
    "says a Stop was lost while June is still at it",
    { turns: [turn({ status: "streaming", reply: "We", stopLostAt: at(31) })] },
    ["you: Now?", "june: We", "error: June didn't get the Stop. Press it again."],
  ],
];

test.each(mergedRows)("a Turn and the log: %s", check);

test("keys a stored Turn's rows as they were while it was live", () => {
  const live = turn({ traceId: "t1", status: "done", reply: "We go." });
  const keys = (messages: ThreadLogInput["messages"]) =>
    threadLog({ messages, turns: [live] }).rows.map((row) => row.key);

  expect(keys([asSent, answered])).toEqual(keys([]));
});
