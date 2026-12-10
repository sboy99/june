import type { Skill, SkillVersion } from "./skills.ts";

/** What a person can do with a Skill. The model has none of these (ADR-0008). */
export type SkillReviewAction = "promote" | "reject" | "rollback" | "deactivate";

/** The Version an action applies to, or why it cannot run. */
export type ReviewPlan =
  { readonly ok: true; readonly version: number } | { readonly ok: false; readonly reason: string };

const refuse = (reason: string): ReviewPlan => ({ ok: false, reason });

const newestOf = (versions: readonly SkillVersion[]): number =>
  Math.max(0, ...versions.map((v) => v.version));

/**
 * Whether `action` may run on the Skill now, and on which Version. The api checks it before it
 * queues the action and the worker checks it again before it writes, so both agree.
 * `requested` is the Version the person named, if any.
 */
export function planReview(
  action: SkillReviewAction,
  skill: Skill,
  versions: readonly SkillVersion[],
  requested?: number,
): ReviewPlan {
  const newest = newestOf(versions);
  if (newest === 0) return refuse("the Skill has no Versions");
  if (action === "rollback") return planRollback(skill, versions, requested);
  if (action === "deactivate") return planDeactivate(skill);
  if (requested !== undefined && requested !== newest)
    return refuse(
      `only the newest Version (${newest}) can be ${action === "promote" ? "promoted" : "rejected"}`,
    );
  if (action === "promote")
    return skill.status === "staged"
      ? { ok: true, version: newest }
      : refuse("only a staged Skill can be promoted");
  return skill.status === "staged" || skill.status === "draft"
    ? { ok: true, version: newest }
    : refuse("only a draft or staged Skill can be rejected");
}

function planDeactivate(skill: Skill): ReviewPlan {
  if (skill.status !== "active" || skill.activeVersion === null)
    return refuse("only an active Skill can be deactivated");
  return { ok: true, version: skill.activeVersion };
}

/** Only a Version a person promoted before may come back: never a draft, a rejected Version or an arbitrary number. */
const promotedBefore = (
  versions: readonly SkillVersion[],
  below = Infinity,
): readonly SkillVersion[] => versions.filter((v) => v.version < below && v.promotedAt != null);

/** A deprecated Skill has no active Version, so a person brings back a promoted Version they name, or the newest promoted one. */
function planRestore(versions: readonly SkillVersion[], requested: number | undefined): ReviewPlan {
  const promoted = promotedBefore(versions);
  if (requested === undefined) {
    return promoted.length === 0
      ? refuse("no Version was ever promoted")
      : { ok: true, version: newestOf(promoted) };
  }
  return restorable(versions, promoted, requested);
}

function restorable(
  versions: readonly SkillVersion[],
  promoted: readonly SkillVersion[],
  target: number,
): ReviewPlan {
  if (!versions.some((v) => v.version === target)) return refuse(`there is no Version ${target}`);
  if (!promoted.some((v) => v.version === target))
    return refuse(`Version ${target} was never promoted, so it cannot be restored`);
  return { ok: true, version: target };
}

function planRollback(
  skill: Skill,
  versions: readonly SkillVersion[],
  requested: number | undefined,
): ReviewPlan {
  const { activeVersion } = skill;
  if (skill.status === "deprecated" && activeVersion === null)
    return planRestore(versions, requested);
  if (activeVersion === null)
    return refuse("the Skill has never been active, so there is nothing to roll back");
  const promoted = promotedBefore(versions);
  if (requested === undefined) {
    const earlier = promotedBefore(versions, activeVersion);
    return earlier.length === 0
      ? refuse("there is no earlier promoted Version")
      : { ok: true, version: newestOf(earlier) };
  }
  if (requested === activeVersion) return refuse(`Version ${requested} is already the active one`);
  return restorable(versions, promoted, requested);
}
