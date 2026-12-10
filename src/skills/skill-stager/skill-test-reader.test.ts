import { expect, test } from "bun:test";

import { SkillTestReader } from "./skill-test-reader.ts";

const reader = new SkillTestReader();
const validTest = (name: string, path = "a.txt") =>
  JSON.stringify({
    name,
    prompt: "do it",
    workspace: { [path]: "x" },
    assertions: [{ kind: "output_contains", text: "x" }],
  });

test("read reports a Version without SKILL.md", () => {
  expect(reader.read({})).toBe("the Version has no SKILL.md");
});

test("read returns tests ordered by number", () => {
  const tests = reader.read({
    "SKILL.md": "body",
    "tests/10.json": validTest("ten"),
    "tests/2.json": validTest("two"),
  });

  expect(typeof tests).toBe("object");
  expect((tests as readonly { name: string }[]).map((t) => t.name)).toEqual(["two", "ten"]);
});

test("read names a file that is not valid JSON", () => {
  const out = reader.read({
    "SKILL.md": "body",
    "tests/1.json": "{nope",
    "tests/2.json": validTest("two"),
  });

  expect(out).toBe("tests/1.json is not valid JSON");
});

test("read rejects a workspace path that leaves /work", () => {
  const out = reader.read({
    "SKILL.md": "body",
    "tests/1.json": validTest("one", "../../etc/passwd"),
    "tests/2.json": validTest("two"),
  });

  expect(out).toBe("tests/1.json names a path outside the workspace");
});

test("read rejects too few tests", () => {
  const out = reader.read({ "SKILL.md": "body", "tests/1.json": validTest("one") });

  expect(out).toBe("fewer than 2 tests");
});
