import { expect, test } from "vitest";
import { keyValue } from "../key-value.ts";

test.each([
  ["mara: left ankle", "mara", "left ankle"],
  ["east gate: opens at 17:00", "east gate", "opens at 17:00"],
  ["The east gate opens at 17:00", "", "The east gate opens at 17:00"],
  ["see http://depot", "", "see http://depot"],
  ["at 17:00: the gate shuts", "at 17:00", "the gate shuts"],
])("reads %j as key %j and value %j", (content, key, value) => {
  expect(keyValue(content)).toEqual({ key, value });
});
