import { expect, test } from "vitest";
import { threadLog } from "../log.ts";
import { at, june, turn, you } from "./log-fixtures.ts";

const scheduled = {
  callId: "a" as never,
  parentCallId: null,
  tool: "files.delete",
  args: {},
  verdict: "deny" as const,
  ok: false,
  output: "denied",
  unattendedAt: at(31),
};

test("lists the warning and error rows, in the order of their rows", () => {
  const { notices } = threadLog({
    messages: [
      you("m1", "Go."),
      june("m2", "Choir.", { kind: "warn" }),
      june("m3", "Yes."),
      june("m4", "Lost.", { kind: "error" }),
    ],
    turns: [],
  });

  expect(notices).toEqual([
    { kind: "warn", rowKey: "m2", at: at(2) },
    { kind: "error", rowKey: "m4", at: at(4) },
  ]);
});

test("points each notice of a live Turn at its row", () => {
  const { rows, notices } = threadLog({
    messages: [],
    turns: [
      turn({
        status: "streaming",
        calls: [scheduled],
        warnings: [{ message: "Weepers.", at: at(32) }],
        stopLostAt: at(33),
      }),
    ],
  });

  expect(notices).toEqual([
    { kind: "warn", rowKey: "c1-warn-0", at: at(32) },
    { kind: "warn", rowKey: "c1-warn-a", at: at(31) },
    { kind: "error", rowKey: "c1-error", at: at(33) },
  ]);
  const keys = rows.map((row) => row.key);
  expect(notices.filter(({ rowKey }) => !keys.includes(rowKey))).toEqual([]);
});

test("has none when nothing went wrong", () => {
  expect(threadLog({ messages: [june("m1", "Yes.")], turns: [] }).notices).toEqual([]);
});
