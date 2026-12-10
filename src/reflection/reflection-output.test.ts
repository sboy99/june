import { expect, test } from "bun:test";

import { parseReflection, ReflectionOutputInvalid } from "./reflection-output.ts";

const fact = { content: "Lives in Pune.", importance: 0.7, supportingTurns: ["t1"] };

test("parses facts, Lessons and a user model, defaulting confidence", () => {
  const out = parseReflection(
    JSON.stringify({
      facts: [fact],
      lessons: [
        { content: "Prefers short answers.", importance: 0.6, supportingTurns: ["t1", "t2"] },
      ],
      userModel: {
        content: "A Pune engineer who likes brevity.",
        importance: 0.8,
        supportingTurns: ["t2"],
      },
    }),
  );

  expect(out.facts).toEqual([{ ...fact, confidence: 0.8 }]);
  expect(out.lessons[0]?.supportingTurns).toEqual(["t1", "t2"]);
  expect(out.userModel?.content).toBe("A Pune engineer who likes brevity.");
});

test("accepts a fenced reply and missing sections", () => {
  const out = parseReflection('```json\n{"facts":[]}\n```');

  expect(out).toEqual({ facts: [], lessons: [], userModel: null, corrections: [] });
});

test.each([
  ["not JSON", "nope"],
  [
    "a Memory with no supporting Turns",
    JSON.stringify({ facts: [{ ...fact, supportingTurns: [] }] }),
  ],
  ["too many facts", JSON.stringify({ facts: Array.from({ length: 6 }, () => fact) })],
  ["importance out of range", JSON.stringify({ facts: [{ ...fact, importance: 2 }] })],
])("rejects %s without echoing model text", (_name, text) => {
  expect(() => parseReflection(text)).toThrow(ReflectionOutputInvalid);
  expect(() => parseReflection(text)).not.toThrow(/Pune/);
});
