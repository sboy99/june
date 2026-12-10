import type { IClock, SkillReplayReport, SkillVersion } from "@june/core";

import { createSkillStagerParts, type SkillStagerParts } from "./skill-stager-parts.ts";
import type { SkillStagerDeps, StageOutcome, StageRequest } from "./types.ts";

const FRONT_MATTER = /^---\n[\s\S]*?\n---\n/;

/**
 * Proves a draft Skill helps before a person sees it (spec decision 8, ADR-0009). It rejects a
 * ceiling that is not within the creator's Grant, replays each test twice in the Sandbox (without
 * and with the Skill) as an Unattended run under the Unattended Policy narrowed to the ceiling,
 * stages only a Skill that passes more tests than the baseline and regresses none, then has the
 * judge read the body. The replay results are stored on the Version either way. Every read is
 * scoped to the given user.
 */
export class SkillStager {
  private readonly clock: IClock;

  constructor(
    private readonly deps: SkillStagerDeps,
    private readonly parts: SkillStagerParts = createSkillStagerParts(deps),
  ) {
    this.clock = deps.clock;
  }

  public async stage(userId: string, name: string, request: StageRequest): Promise<StageOutcome> {
    const skill = await this.deps.skills.find(userId, name);
    const version = (await this.deps.skills.listVersions(userId, name)).find(
      (v) => v.version === request.version,
    );
    if (!skill || !version) return { status: "not_found" };
    const files = await this.deps.store.read(userId, name, version.gitSha);
    if (!files) return { status: "not_found" };
    const rejected = (reason: string, report?: SkillReplayReport): StageOutcome => ({
      status: "rejected",
      version: version.version,
      reason,
      ...(report ? { report } : {}),
    });

    const outside = this.parts.ceilings.outside(request.creatorGrant, version.toolCeiling);
    if (outside.length > 0)
      return rejected(`Tool ceiling exceeds the creator's Grant: ${outside.join(", ")}`);
    const tests = this.parts.tests.read(files);
    if (typeof tests === "string") return rejected(tests);

    const body = files["SKILL.md"]!.replace(FRONT_MATTER, "").trim();
    const policy = this.parts.ceilings.narrow(version.toolCeiling);
    const results = await this.parts.replays.runAll(userId, tests, policy, body);
    const report = this.parts.evaluator.summarise(results, null);
    const failure = this.parts.evaluator.comparisonFailure(report);
    if (failure) {
      await this.store(userId, name, version, report);
      return { status: "not_staged", version: version.version, reason: failure, report };
    }

    const judge = await this.deps.judge.check(body, {
      ...this.parts.envelopes.forUser(userId),
      traceId: this.deps.ids.nextTraceId(),
    });
    const judged: SkillReplayReport = { ...report, judge };
    await this.store(userId, name, version, judged);
    if (!judge.passed) return rejected(`The judge rejected the body: ${judge.reason}`, judged);
    await this.deps.skills.save({
      ...skill,
      status: "staged",
      updatedAt: this.clock.now().toISOString(),
    });
    return { status: "staged", version: version.version, report: judged };
  }

  private async store(
    userId: string,
    name: string,
    version: SkillVersion,
    report: SkillReplayReport,
  ): Promise<void> {
    await this.deps.skills.recordReplay(
      userId,
      name,
      version.version,
      report.withSkillPassed / report.results.length,
      report,
    );
  }
}
