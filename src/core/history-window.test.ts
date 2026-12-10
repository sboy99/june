import { expect, test } from "bun:test";

import { selectHistoryWindow, turnsBetween, turnsToSummarize } from "./history-window.ts";
import type { Message } from "./session.ts";

const msg = (role: Message["role"], content: string, partial = false): Message => ({
  id: crypto.randomUUID(),
  sessionId: "s",
  userId: "u",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

const texts = (messages: readonly Message[]) => messages.map((m) => m.content);

// 8 chars each = 2 tokens per message, 4 tokens per Turn.
const history = [
  msg("user", "aaaaaaaa"),
  msg("assistant", "bbbbbbbb"),
  msg("user", "cccccccc"),
  msg("assistant", "dddddddd"),
  msg("user", "eeeeeeee"),
  msg("assistant", "ffffffff"),
];

test("keeps the newest whole Turns that fit and drops older ones whole", () => {
  expect(texts(selectHistoryWindow(history, 8))).toEqual([
    "cccccccc",
    "dddddddd",
    "eeeeeeee",
    "ffffffff",
  ]);
});

test("a budget that fits everything keeps the whole history oldest first", () => {
  expect(selectHistoryWindow(history, 12)).toEqual(history);
});

test("never splits a Turn: a budget between two Turns keeps only the whole ones", () => {
  expect(texts(selectHistoryWindow(history, 7))).toEqual(["eeeeeeee", "ffffffff"]);
});

test("drops a single Turn larger than the budget instead of truncating it", () => {
  expect(selectHistoryWindow(history, 3)).toEqual([]);
});

test("stops at the first Turn that does not fit rather than skipping to older small ones", () => {
  const mixed = [
    msg("user", "ab"),
    msg("assistant", "ab"),
    msg("user", "x".repeat(40)),
    msg("assistant", "ok"),
  ];

  expect(selectHistoryWindow(mixed, 5)).toEqual([]);
});

test("a trailing user message with no reply is its own Turn", () => {
  const trailing = [...history.slice(0, 2), msg("user", "gggggggg")];

  expect(texts(selectHistoryWindow(trailing, 2))).toEqual(["gggggggg"]);
});

test("a partial assistant reply stays with its user message and counts toward the Turn", () => {
  const partial = [msg("user", "aaaaaaaa"), msg("assistant", "bbbb", true)];

  expect(selectHistoryWindow(partial, 3)).toEqual(partial);
  expect(selectHistoryWindow(partial, 2)).toEqual([]);
});

test("empty messages are ignored and cost nothing", () => {
  const withEmpty = [msg("user", "aaaaaaaa"), msg("assistant", "")];

  expect(texts(selectHistoryWindow(withEmpty, 2))).toEqual(["aaaaaaaa"]);
});

test("a zero budget keeps nothing", () => {
  expect(selectHistoryWindow(history, 0)).toEqual([]);
});

test("the Turns that fell out of the window are the ones to summarize, oldest first", () => {
  const dropped = turnsToSummarize(history, 4, null);

  expect(dropped.map((turn) => texts(turn))).toEqual([
    ["aaaaaaaa", "bbbbbbbb"],
    ["cccccccc", "dddddddd"],
  ]);
});

test("nothing is to summarize while every Turn fits the window", () => {
  expect(turnsToSummarize(history, 12, null)).toEqual([]);
});

test("Turns up to and including the summary's last Turn are not summarized again", () => {
  const firstTurnId = history[0]!.id;

  expect(turnsToSummarize(history, 4, firstTurnId).map((turn) => texts(turn))).toEqual([
    ["cccccccc", "dddddddd"],
  ]);
  expect(turnsToSummarize(history, 4, history[2]!.id)).toEqual([]);
});

test("a summary that already reaches past the window start leaves nothing to summarize", () => {
  expect(turnsToSummarize(history, 4, history[4]!.id)).toEqual([]);
});

test("the Turns after one Turn and through another, oldest first", () => {
  const [u1, , u2, , u3] = history;

  expect(turnsBetween(history, null, u2!.id).map((turn) => texts(turn))).toEqual([
    ["aaaaaaaa", "bbbbbbbb"],
    ["cccccccc", "dddddddd"],
  ]);
  expect(turnsBetween(history, u1!.id, u3!.id).map((turn) => texts(turn))).toEqual([
    ["cccccccc", "dddddddd"],
    ["eeeeeeee", "ffffffff"],
  ]);
});

test("nothing lies between a Turn and an earlier or unknown one", () => {
  const [u1, , u2] = history;

  expect(turnsBetween(history, u2!.id, u1!.id)).toEqual([]);
  expect(turnsBetween(history, u2!.id, u2!.id)).toEqual([]);
  expect(turnsBetween(history, null, "gone")).toEqual([]);
});
