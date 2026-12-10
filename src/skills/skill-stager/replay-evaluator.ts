import type { SkillJudgement, SkillReplayReport, SkillReplayTestResult } from "@june/core";

/** Turns replay results into a report and decides whether they earn staging. */
export class ReplayEvaluator {
  public summarise(
    results: readonly SkillReplayTestResult[],
    judge: SkillJudgement | null,
  ): SkillReplayReport {
    return {
      results,
      baselinePassed: results.filter((r) => r.baselinePassed).length,
      withSkillPassed: results.filter((r) => r.withSkillPassed).length,
      regressions: results.filter((r) => r.baselinePassed && !r.withSkillPassed).length,
      judge,
    };
  }

  /** ADR-0009: more passes than the baseline and no regression, else the reason it fails. */
  public comparisonFailure(report: SkillReplayReport): string | null {
    if (report.regressions > 0)
      return `regressed ${report.regressions} test(s) the baseline passed`;
    if (report.withSkillPassed <= report.baselinePassed)
      return `passed ${report.withSkillPassed} test(s), no more than the baseline's ${report.baselinePassed}`;
    return null;
  }
}
