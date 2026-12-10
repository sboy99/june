import { expect, test } from "bun:test";

import { ReplayEvaluator } from "./replay-evaluator.ts";

const evaluator = new ReplayEvaluator();
const result = (test: string, baselinePassed: boolean, withSkillPassed: boolean) => ({
  test,
  baselinePassed,
  withSkillPassed,
});

test("summarise counts passes and regressions", () => {
  const report = evaluator.summarise(
    [result("a", true, false), result("b", false, true), result("c", false, true)],
    null,
  );

  expect(report.baselinePassed).toBe(1);
  expect(report.withSkillPassed).toBe(2);
  expect(report.regressions).toBe(1);
  expect(report.judge).toBeNull();
});

test("comparisonFailure names a regression", () => {
  const report = evaluator.summarise([result("a", true, false), result("b", false, true)], null);

  expect(evaluator.comparisonFailure(report)).toBe("regressed 1 test(s) the baseline passed");
});

test("comparisonFailure rejects a tie with the baseline", () => {
  const report = evaluator.summarise([result("a", true, true), result("b", false, false)], null);

  expect(evaluator.comparisonFailure(report)).toBe(
    "passed 1 test(s), no more than the baseline's 1",
  );
});

test("comparisonFailure is null when the Skill beats the baseline with no regression", () => {
  const report = evaluator.summarise([result("a", false, true), result("b", true, true)], null);

  expect(evaluator.comparisonFailure(report)).toBeNull();
});
