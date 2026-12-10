import { expect, test } from "bun:test";

import { canonicalJson, canonicalToolCall } from "./index.ts";

test("keys are sorted at every depth and arrays keep their order", () => {
  expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } })).toBe(
    '{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}',
  );
});

test("equal Tool calls canonicalise identically whatever their key order", () => {
  const one = canonicalToolCall({ callId: "c", toolName: "t", args: { x: 1, y: 2 } });
  const two = canonicalToolCall({ toolName: "t", args: { y: 2, x: 1 }, callId: "c" });
  expect(one).toBe(two);
  expect(one).toBe('{"args":{"x":1,"y":2},"callId":"c","toolName":"t"}');
});
