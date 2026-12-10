import { expect, test } from "bun:test";

import { parseInput, parseScheduleArgs, parseSkillArgs } from "./repl-input.ts";

test("parses slash commands with their trimmed argument", () => {
  expect(parseInput("/exit")).toEqual({ kind: "exit" });
  expect(parseInput("/new")).toEqual({ kind: "new" });
  expect(parseInput("/up")).toEqual({ kind: "rate", rating: "thumbs_up" });
  expect(parseInput("/down")).toEqual({ kind: "rate", rating: "thumbs_down" });
  expect(parseInput("/memories")).toEqual({ kind: "memories" });
  expect(parseInput("/forget  abc ")).toEqual({ kind: "forget", argument: "abc" });
  expect(parseInput("/schedules")).toEqual({ kind: "schedules", argument: "" });
  expect(parseInput("/skills show x")).toEqual({ kind: "skills", argument: "show x" });
  expect(parseInput("/runs 12")).toEqual({ kind: "runs", argument: "12" });
});

test("treats anything else, including a command prefix without a space, as a message", () => {
  expect(parseInput("hello")).toEqual({ kind: "say", content: "hello" });
  expect(parseInput("/forgetful")).toEqual({ kind: "say", content: "/forgetful" });
});

test("parses schedule arguments, rejecting bad shapes", () => {
  expect(parseScheduleArgs("pause abc")).toEqual({ action: "pause", typedId: "abc" });
  expect(parseScheduleArgs("pause")).toBeUndefined();
  expect(parseScheduleArgs("pause a b")).toBeUndefined();
  expect(parseScheduleArgs("nuke a")).toBeUndefined();
});

test("parses skill arguments, rejecting bad shapes", () => {
  expect(parseSkillArgs("show s 2")).toEqual({ action: "show", typedName: "s", version: 2 });
  expect(parseSkillArgs("promote s")).toEqual({
    action: "promote",
    typedName: "s",
    version: undefined,
  });
  expect(parseSkillArgs("show s x")).toBeUndefined();
  expect(parseSkillArgs("show")).toBeUndefined();
  expect(parseSkillArgs("show s 1 2")).toBeUndefined();
  expect(parseSkillArgs("zap s")).toBeUndefined();
});
