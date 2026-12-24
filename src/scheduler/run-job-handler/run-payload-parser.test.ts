import { expect, test } from "bun:test";

import { RunPayloadParser } from "./run-payload-parser.ts";

const parser = new RunPayloadParser();

test("parses a payload with user, schedule and fire time", () => {
  const text = JSON.stringify({ userId: "u", scheduleId: "s", fireTime: "t", extra: 1 });

  expect(parser.parse(text)).toEqual({ userId: "u", scheduleId: "s", fireTime: "t" });
});

test("throws when a field is missing or not a string", () => {
  expect(() => parser.parse(JSON.stringify({ userId: "u", scheduleId: 1, fireTime: "t" }))).toThrow(
    "invalid run payload",
  );
  expect(() => parser.parse("null")).toThrow("invalid run payload");
});

test("names the Run after the Schedule and fire time", () => {
  expect(parser.runIdFor({ userId: "u", scheduleId: "s", fireTime: "t" })).toBe("run:s:t");
});

test("a Run asked for by hand keeps its ask id and is named after it", () => {
  const payload = { userId: "u", scheduleId: "s", fireTime: "t", manualId: "m" };

  expect(parser.parse(JSON.stringify(payload))).toEqual(payload);
  expect(parser.runIdFor(payload)).toBe("run:s:manual:m");
  expect(() => parser.parse(JSON.stringify({ ...payload, manualId: 1 }))).toThrow();
});
