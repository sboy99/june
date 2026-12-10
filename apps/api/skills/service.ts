import { planReview, SKILL_REVIEW_JOB } from "@june/core";
import type {
  IClock,
  IIdGenerator,
  IJobStore,
  ISkillRepository,
  ISkillStore,
  SkillReplayReport,
  SkillReviewAction,
  SkillReviewPayload,
  SkillStatus,
} from "@june/core";

import { diffFiles, type FileDiff } from "./diff.ts";

/**
 * The api only reads Skills (rows from the index, files through a read-only reader) and queues
 * the person's decisions as jobs; the worker is the only writer of the skills repo (ADR-0008).
 */
export interface SkillsDeps {
  readonly skills: Pick<ISkillRepository, "find" | "listByUser" | "listVersions">;
  readonly skillFiles: Pick<ISkillStore, "read">;
  readonly jobs: IJobStore;
  /** The single configured user (`JUNE_USER_ID`). Every read and every queued job is scoped to it. */
  readonly userId: string;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface SkillSummary {
  readonly name: string;
  readonly status: SkillStatus;
  readonly activeVersion: number | null;
  readonly latestVersion: number;
  readonly evalScore: number | null;
  readonly updatedAt: string;
}

export interface SkillDetail {
  readonly name: string;
  readonly status: SkillStatus;
  readonly activeVersion: number | null;
  readonly versions: readonly {
    readonly version: number;
    readonly evalScore: number | null;
    readonly createdAt: string;
  }[];
  /** The Version shown: the newest unless one was asked for. */
  readonly shown: {
    readonly version: number;
    readonly toolCeiling: readonly string[];
    readonly evalScore: number | null;
    readonly replay: SkillReplayReport | null;
  };
  /** What the shown Version changes against `base`: the active Version, or the one before when it is the active one. */
  readonly diff: { readonly base: number | null; readonly files: readonly FileDiff[] };
}

/** The user's Skills, oldest first, optionally of one status. */
export async function listSkills(
  deps: SkillsDeps,
  status?: SkillStatus,
): Promise<readonly SkillSummary[]> {
  const skills = (await deps.skills.listByUser(deps.userId)).filter(
    (s) => status === undefined || s.status === status,
  );
  return Promise.all(
    skills.map(async (s) => {
      const latest = (await deps.skills.listVersions(deps.userId, s.name)).at(-1);
      return {
        name: s.name,
        status: s.status,
        activeVersion: s.activeVersion,
        latestVersion: latest?.version ?? 0,
        evalScore: latest?.evalScore ?? null,
        updatedAt: s.updatedAt,
      };
    }),
  );
}

/** One Skill with its replay results and the diff of the Version shown; null for an unknown name, Version or another user's Skill. */
export async function showSkill(
  deps: SkillsDeps,
  name: string,
  version?: number,
): Promise<SkillDetail | null> {
  const skill = await deps.skills.find(deps.userId, name);
  if (!skill) return null;
  const versions = await deps.skills.listVersions(deps.userId, name);
  const shown =
    version === undefined ? versions.at(-1) : versions.find((v) => v.version === version);
  if (!shown) return null;
  const base = baseVersion(
    skill.activeVersion,
    shown.version,
    versions.map((v) => v.version),
  );
  const after = (await deps.skillFiles.read(deps.userId, name, shown.gitSha)) ?? {};
  const baseSha = versions.find((v) => v.version === base)?.gitSha;
  const before = baseSha ? await deps.skillFiles.read(deps.userId, name, baseSha) : null;
  return {
    name,
    status: skill.status,
    activeVersion: skill.activeVersion,
    versions: versions.map(({ version, evalScore, createdAt }) => ({
      version,
      evalScore,
      createdAt,
    })),
    shown: {
      version: shown.version,
      toolCeiling: shown.toolCeiling,
      evalScore: shown.evalScore,
      replay: shown.replay,
    },
    diff: { base, files: diffFiles(before, after) },
  };
}

function baseVersion(active: number | null, shown: number, all: readonly number[]): number | null {
  if (active !== null && active !== shown) return active;
  const earlier = all.filter((v) => v < shown);
  return earlier.length > 0 ? Math.max(...earlier) : null;
}

export type ReviewRequestOutcome =
  | { readonly status: "queued"; readonly jobId: string }
  | { readonly status: "not_found" }
  | { readonly status: "refused"; readonly reason: string };

const REVIEW_MAX_ATTEMPTS = 3;

/** Checks the action against the Skill now, then queues it for the worker. Nothing is written here. */
export async function requestReview(
  deps: SkillsDeps,
  name: string,
  action: SkillReviewAction,
  version?: number,
): Promise<ReviewRequestOutcome> {
  const skill = await deps.skills.find(deps.userId, name);
  if (!skill) return { status: "not_found" };
  const plan = planReview(
    action,
    skill,
    await deps.skills.listVersions(deps.userId, name),
    version,
  );
  if (!plan.ok) return { status: "refused", reason: plan.reason };
  const payload: SkillReviewPayload = {
    userId: deps.userId,
    name,
    action,
    ...(version === undefined ? {} : { version }),
  };
  const now = deps.clock.now().getTime();
  const job = await deps.jobs.insert({
    id: deps.ids.next(),
    kind: SKILL_REVIEW_JOB,
    payload: JSON.stringify(payload),
    maxAttempts: REVIEW_MAX_ATTEMPTS,
    runAt: now,
    now,
  });
  return { status: "queued", jobId: job.id };
}
