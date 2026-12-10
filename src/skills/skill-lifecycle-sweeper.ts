import type {
  IClock,
  ILeaseLock,
  ISkillOutcomeRepository,
  ISkillRepository,
  Skill,
  SkillOutcome,
} from "@june/core";

import type { SkillReviewer } from "./skill-reviewer.ts";

/** The per-user Skill sweep lock; one Skill Lifecycle sweep at a time per user. */
export const skillLifecycleLockName = (userId: string): string => `skill-lifecycle:${userId}`;

/** Another sweep of the same user holds the lock; the caller retries later. */
export class SkillLifecycleBusy extends Error {
  constructor() {
    super("another Skill Lifecycle sweep holds this user's lock");
    this.name = "SkillLifecycleBusy";
  }
}

/** When a weak Skill is deprecated (the `@june/config` loader returns this shape). */
export interface SkillLifecycleConfig {
  /** A Skill injected fewer times than this is never deprecated. */
  readonly minInjections: number;
  /** A Skill whose Correction or thumbs-down rate is above this is deprecated. */
  readonly maxBadRate: number;
}

export interface SkillLifecycleSweeperDeps {
  readonly skills: Pick<ISkillRepository, "listByUser">;
  readonly outcomes: ISkillOutcomeRepository;
  /** Deprecation is the reviewer's `deactivate`: it only deactivates, so a person can roll back. */
  readonly reviewer: Pick<SkillReviewer, "apply">;
  readonly lock: ILeaseLock;
  readonly config: SkillLifecycleConfig;
  readonly clock: IClock;
}

/** A Skill that is (or would be) deprecated. Names and counts only. */
export interface DeprecatedEntry {
  readonly skillName: string;
  readonly version: number;
  readonly injections: number;
  readonly badTurns: number;
  readonly badRate: number;
}

/** What a sweep changes. A dry run reports exactly what an applied sweep does. */
export interface SkillLifecycleReport {
  readonly userId: string;
  readonly at: string;
  readonly deprecated: readonly DeprecatedEntry[];
}

export interface SkillSweepResult {
  readonly report: SkillLifecycleReport;
  /** False for a dry run: nothing was changed. */
  readonly applied: boolean;
}

/**
 * The Skill part of the nightly Lifecycle sweep (spec decision 10). An active Skill whose active
 * Version was injected into at least `minInjections` Turns, with a Correction or thumbs-down on
 * more than `maxBadRate` of them, is deactivated. Nothing is ever promoted here. It plans first,
 * then applies the plan, so the dry-run report is the applied report. Every read is scoped to the
 * user, and the sweep holds `skill-lifecycle:<user>` or throws `SkillLifecycleBusy`.
 */
export class SkillLifecycleSweeper {
  private readonly clock: IClock;

  constructor(private readonly deps: SkillLifecycleSweeperDeps) {
    this.clock = deps.clock;
  }

  public async sweep(
    userId: string,
    { dryRun }: { readonly dryRun: boolean },
  ): Promise<SkillSweepResult> {
    const lockName = skillLifecycleLockName(userId);
    if (!(await this.deps.lock.tryAcquire(lockName))) throw new SkillLifecycleBusy();
    try {
      const deprecated = await this.plan(userId);
      const report: SkillLifecycleReport = {
        userId,
        at: this.clock.now().toISOString(),
        deprecated,
      };
      if (!dryRun) await this.apply(userId, deprecated);
      return { report, applied: !dryRun };
    } finally {
      await this.deps.lock.release(lockName);
    }
  }

  private async plan(userId: string): Promise<readonly DeprecatedEntry[]> {
    const [skills, outcomes] = await Promise.all([
      this.deps.skills.listByUser(userId),
      this.deps.outcomes.listOutcomes(userId),
    ]);
    return skills.flatMap((skill) => this.weakness(skill, outcomes));
  }

  private weakness(skill: Skill, outcomes: readonly SkillOutcome[]): readonly DeprecatedEntry[] {
    if (skill.status !== "active" || skill.activeVersion === null) return [];
    const outcome = outcomes.find(
      (o) => o.skillName === skill.name && o.version === skill.activeVersion,
    );
    if (!outcome || outcome.injections < this.deps.config.minInjections) return [];
    const badRate = outcome.badTurns / outcome.injections;
    if (badRate <= this.deps.config.maxBadRate) return [];
    return [
      {
        skillName: skill.name,
        version: outcome.version,
        injections: outcome.injections,
        badTurns: outcome.badTurns,
        badRate,
      },
    ];
  }

  private async apply(userId: string, deprecated: readonly DeprecatedEntry[]): Promise<void> {
    for (const entry of deprecated) {
      await this.deps.reviewer.apply({ userId, name: entry.skillName, action: "deactivate" });
    }
  }
}
