import { planReview } from "@june/core";
import type {
  IClock,
  ISkillRepository,
  ISkillStore,
  Skill,
  SkillReviewAction,
  SkillVersion,
} from "@june/core";

export interface SkillReviewerDeps {
  readonly skills: ISkillRepository;
  readonly store: Pick<ISkillStore, "rollback">;
  readonly clock: IClock;
}

/** What a review action did. Only a person's `promote` or `rollback` makes a Version active. */
export type ReviewOutcome =
  | {
      readonly status: "promoted" | "rejected" | "rolled_back" | "deactivated";
      readonly version: number;
    }
  | { readonly status: "not_found" }
  | { readonly status: "refused"; readonly reason: string };

export interface ReviewRequest {
  readonly userId: string;
  readonly name: string;
  readonly action: SkillReviewAction;
  readonly version?: number;
}

/**
 * Applies a person's decision on a Skill (spec decision 4, ADR-0008). Nothing here runs on a
 * timer or on the model's say-so: it is called only by the `skills.review` job a person's request
 * queued. One Version is active at a time, tracked by the Skill's `activeVersion`. Every read and
 * write is scoped to the request's user.
 */
export class SkillReviewer {
  private readonly clock: IClock;

  constructor(private readonly deps: SkillReviewerDeps) {
    this.clock = deps.clock;
  }

  public async apply({ userId, name, action, version }: ReviewRequest): Promise<ReviewOutcome> {
    const skill = await this.deps.skills.find(userId, name);
    if (!skill) return { status: "not_found" };
    const versions = await this.deps.skills.listVersions(userId, name);
    const plan = planReview(action, skill, versions, version);
    if (!plan.ok) return { status: "refused", reason: plan.reason };
    if (action === "promote") return this.promote(skill, plan.version);
    if (action === "reject") return this.reject(skill, plan.version);
    if (action === "deactivate") return this.deactivate(skill, plan.version);
    return this.rollback(skill, versions, plan.version);
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  /** The staged Version becomes the one active Version; the previous one stops being active. */
  private async promote(skill: Skill, version: number): Promise<ReviewOutcome> {
    await this.deps.skills.markPromoted(skill.userId, skill.name, version, this.now());
    await this.deps.skills.save({
      ...skill,
      status: "active",
      activeVersion: version,
      updatedAt: this.now(),
    });
    return { status: "promoted", version };
  }

  /** The Skill goes back to what it was: still active at its old Version, or deprecated when it never was. */
  private async reject(skill: Skill, version: number): Promise<ReviewOutcome> {
    const status = skill.activeVersion === null ? "deprecated" : "active";
    await this.deps.skills.save({ ...skill, status, updatedAt: this.now() });
    return { status: "rejected", version };
  }

  /** The active Skill stops being injected: deprecated, no active Version. Its Versions stay for a later rollback by a person. */
  private async deactivate(skill: Skill, version: number): Promise<ReviewOutcome> {
    await this.deps.skills.save({
      ...skill,
      status: "deprecated",
      activeVersion: null,
      updatedAt: this.now(),
    });
    return { status: "deactivated", version };
  }

  /** The earlier promoted Version's content comes back as a new commit and a new Version, promoted by this decision, with its eval score. */
  private async rollback(
    skill: Skill,
    versions: readonly SkillVersion[],
    target: number,
  ): Promise<ReviewOutcome> {
    const earlier = versions.find((v) => v.version === target)!;
    const gitSha = await this.deps.store.rollback(skill.userId, skill.name, earlier.gitSha);
    const version = Math.max(...versions.map((v) => v.version)) + 1;
    await this.deps.skills.addVersion({
      ...earlier,
      version,
      gitSha,
      promotedAt: this.now(),
      createdAt: this.now(),
    });
    await this.deps.skills.save({
      ...skill,
      status: "active",
      activeVersion: version,
      updatedAt: this.now(),
    });
    return { status: "rolled_back", version };
  }
}
