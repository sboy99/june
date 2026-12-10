import { expect, test } from "bun:test";

import { planReview } from "./skill-review.ts";

test("deactivate applies only to an active Skill and targets its active Version", () => {
  const active = skill({ status: "active", activeVersion: 2 });
  expect(planReview("deactivate", active, versions(2))).toEqual({ ok: true, version: 2 });
  expect(planReview("deactivate", skill({ status: "staged" }), versions(2))).toMatchObject({
    ok: false,
  });
});
import type { Skill, SkillVersion } from "./skills.ts";

const skill = (overrides: Partial<Skill> = {}): Skill => ({
  userId: "u",
  name: "s",
  status: "staged",
  activeVersion: null,
  createdAt: "t",
  updatedAt: "t",
  ...overrides,
});
/** `promoted` lists the Version numbers a person promoted; by default every one. */
const versions = (n: number, promoted?: readonly number[]): readonly SkillVersion[] =>
  Array.from({ length: n }, (_, i) => ({
    userId: "u",
    skillName: "s",
    version: i + 1,
    gitSha: "a".repeat(40),
    toolCeiling: [],
    evalScore: null,
    replay: null,
    promotedAt: (promoted ?? Array.from({ length: n }, (_, j) => j + 1)).includes(i + 1)
      ? "t"
      : null,
    createdAt: "t",
  }));

test("a staged Skill can be promoted at its newest Version only", () => {
  expect(planReview("promote", skill(), versions(2))).toEqual({ ok: true, version: 2 });
  expect(planReview("promote", skill(), versions(2), 1)).toMatchObject({ ok: false });
});

test("a draft, active or deprecated Skill cannot be promoted: only a staged one", () => {
  for (const status of ["draft", "active", "deprecated"] as const) {
    expect(planReview("promote", skill({ status }), versions(1))).toMatchObject({ ok: false });
  }
});

test("a Skill with no Versions is not reviewable", () => {
  expect(planReview("promote", skill(), [])).toMatchObject({ ok: false });
});

test("a staged or draft Skill can be rejected, an active one cannot", () => {
  expect(planReview("reject", skill({ status: "draft" }), versions(1))).toEqual({
    ok: true,
    version: 1,
  });
  expect(planReview("reject", skill(), versions(1))).toEqual({ ok: true, version: 1 });
  expect(
    planReview("reject", skill({ status: "active", activeVersion: 1 }), versions(1)),
  ).toMatchObject({ ok: false });
});

test("a rollback defaults to the Version before the active one", () => {
  const active = skill({ status: "active", activeVersion: 3 });
  expect(planReview("rollback", active, versions(3))).toEqual({ ok: true, version: 2 });
  expect(planReview("rollback", active, versions(3), 1)).toEqual({ ok: true, version: 1 });
});

test("a rollback needs an active Version and a different, existing target", () => {
  expect(planReview("rollback", skill({ status: "draft" }), versions(2))).toMatchObject({
    ok: false,
  });
  const active = skill({ status: "active", activeVersion: 2 });
  expect(planReview("rollback", active, versions(2), 2)).toMatchObject({ ok: false });
  expect(planReview("rollback", active, versions(2), 9)).toMatchObject({ ok: false });
  expect(
    planReview("rollback", skill({ status: "active", activeVersion: 1 }), versions(1)),
  ).toMatchObject({ ok: false });
});

test("a deprecated Skill can be rolled back to its newest Version, or to the one a person names", () => {
  const deprecated = skill({ status: "deprecated", activeVersion: null });
  expect(planReview("rollback", deprecated, versions(3))).toEqual({ ok: true, version: 3 });
  expect(planReview("rollback", deprecated, versions(3), 1)).toEqual({ ok: true, version: 1 });
  expect(planReview("rollback", deprecated, versions(3), 9)).toMatchObject({ ok: false });
});

test("a rollback never restores a Version nobody promoted: not a draft, not a rejected one", () => {
  const active = skill({ status: "active", activeVersion: 3 });
  const history = versions(3, [1, 3]);
  expect(planReview("rollback", active, history)).toEqual({ ok: true, version: 1 });
  expect(planReview("rollback", active, history, 2)).toMatchObject({ ok: false });
  expect(planReview("rollback", active, versions(3, [3]))).toMatchObject({ ok: false });
});

test("a deprecated Skill is restored only to a Version a person promoted before", () => {
  const deprecated = skill({ status: "deprecated", activeVersion: null });
  const history = versions(3, [1, 2]);
  expect(planReview("rollback", deprecated, history)).toEqual({ ok: true, version: 2 });
  expect(planReview("rollback", deprecated, history, 3)).toMatchObject({ ok: false });
  expect(planReview("rollback", deprecated, versions(2, []))).toMatchObject({ ok: false });
});
