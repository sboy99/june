import type { Principal } from "./envelope.ts";
import type { ToolRule } from "./policy.ts";
import type { SkillReviewAction } from "./skill-review.ts";

export type JobStatus = "pending" | "running" | "done" | "failed";

export interface JobRecord {
  readonly id: string;
  readonly kind: string;
  /** JSON text. */
  readonly payload: string;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  /** Epoch ms: not claimable before this. */
  readonly runAt: number;
  /** Epoch ms: a running job whose lease has passed can be claimed again. */
  readonly leaseUntil: number | null;
  readonly lastError: string | null;
}

export interface NewJob {
  readonly id: string;
  readonly kind: string;
  readonly payload: string;
  readonly maxAttempts: number;
  readonly runAt: number;
  readonly now: number;
}

/** Persistence for the job queue. Each method is atomic. */
export interface IJobStore {
  insert(job: NewJob): Promise<JobRecord>;
  /**
   * Claims one due job (pending, or running with an expired lease and attempts left),
   * increments its attempts and sets its lease. Returns null when nothing is due.
   */
  claimNext(now: number, leaseUntil: number): Promise<JobRecord | null>;
  /** Only affects a running job. */
  markDone(id: string, now: number): Promise<void>;
  /** Only affects a running job. `retryAt` null means attempts are exhausted: terminal failure. */
  markFailed(id: string, now: number, error: string, retryAt: number | null): Promise<void>;
  get(id: string): Promise<JobRecord | null>;
  /**
   * Hands running jobs back (shutdown): each goes to pending with no lease, and the attempt the
   * interruption cost is refunded. Only affects running jobs.
   */
  releaseLeases(ids: readonly string[], now: number): Promise<void>;
}

/** Persistence for named lease locks. Each method is atomic. */
export interface ILockStore {
  /** Acquires a free or expired lock, or renews one already held by `owner`. */
  tryAcquire(name: string, owner: string, now: number, leaseUntil: number): Promise<boolean>;
  release(name: string, owner: string): Promise<void>;
}

/** Attempts for every job committed with a Turn's reply (Extraction, Feedback classification, Session summary). */
export const TURN_JOB_MAX_ATTEMPTS = 3;

/** Job kind for Extraction of one finished Turn (ADR-0005). Job id: `memory.extract:<turnId>`. */
export const TURN_EXTRACT_JOB = "memory.extract";

/** The deterministic job id that makes enqueueing Extraction exactly-once per Turn. */
export const turnExtractJobId = (turnId: string): string => `${TURN_EXTRACT_JOB}:${turnId}`;

export interface TurnExtractPayload {
  /** The Principal that ran the Turn; Extraction only learns from `user` Turns. */
  readonly principal: Principal;
  readonly userId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly traceId: string;
}

/** Job kind for classifying one finished Turn as a Correction or Re-ask. Job id: `feedback.classify:<turnId>`. */
export const FEEDBACK_CLASSIFY_JOB = "feedback.classify";

/** The deterministic job id that makes enqueueing classification exactly-once per Turn. */
export const feedbackClassifyJobId = (turnId: string): string =>
  `${FEEDBACK_CLASSIFY_JOB}:${turnId}`;

/** Same shape as Extraction's: who ran the Turn, and where it is stored. */
export type FeedbackClassifyPayload = TurnExtractPayload;

/** Job kind for a re-index to a new Embedding version. Payload: `{ version: "<model>@<dim>" }`. */
export const REINDEX_JOB = "memory.reindex";

/** Job id of the re-index to one version: `memory.reindex:<model>@<dim>`. */
export const reindexJobId = (versionKey: string): string => `${REINDEX_JOB}:${versionKey}`;

export interface ReindexPayload {
  /** `embeddingVersionKey` of the target version. */
  readonly version: string;
}

/** Job kind for mining Skills from one finished Reflection's Window. Job id: `skills.mine:<reflection job id>`. */
export const SKILL_MINE_JOB = "skills.mine";

/** The deterministic job id that makes enqueueing the miner exactly-once per Reflection job. */
export const skillMineJobId = (reflectionJobId: string): string =>
  `${SKILL_MINE_JOB}:${reflectionJobId}`;

/** The Window a finished Reflection read; the miner re-reads the same Turns, never Reflection's output. */
export interface SkillMinePayload {
  readonly userId: string;
  /** Finished Turn ids (user message ids), oldest first. */
  readonly turnIds: readonly string[];
  readonly since: string | null;
}

/** Job kind for one Reflection over one Window. Job id: `reflection.run:<userId>:<window hash>`. */
export const REFLECTION_JOB = "reflection.run";

/**
 * Everything one Reflection needs to be repeatable. The trigger fixes the Window and the input
 * Memory ids when it enqueues, so a retry or a second run of the same job reads the same input.
 */
export interface ReflectionPayload {
  readonly userId: string;
  /** The Window: finished Turn ids (user message ids), oldest first. */
  readonly turnIds: readonly string[];
  /** Where the Window search started: the previous Window end, or null; re-reads the same messages. */
  readonly since: string | null;
  /** `createdAt` of the Window's last Turn; the next Window starts after it. */
  readonly windowEnd: string;
  /** Ids of the user's live Semantic memories when the Window was fixed. */
  readonly inputMemoryIds: readonly string[];
}

/** Job kind for staging a freshly mined Skill Version. Job id: `skills.stage:<userId>:<name>:<version>`. */
export const SKILL_STAGE_JOB = "skills.stage";

/** The deterministic job id that makes enqueueing staging exactly-once per Version. */
export const skillStageJobId = (userId: string, name: string, version: number): string =>
  `${SKILL_STAGE_JOB}:${userId}:${name}:${version}`;

export interface SkillStagePayload {
  readonly userId: string;
  readonly name: string;
  readonly version: number;
  /** The Grant the source Turns ran under; the Skill's Tool ceiling must fit inside it. */
  readonly creatorGrant: readonly ToolRule[];
}

/** Job kind for a person's promote, reject or rollback of a Skill. The worker is the only writer of the skills repo. */
export const SKILL_REVIEW_JOB = "skills.review";

export interface SkillReviewPayload {
  readonly userId: string;
  readonly name: string;
  readonly action: SkillReviewAction;
  /** The Version the person named; promote and reject take the newest, rollback the one before the active. */
  readonly version?: number;
}

/** Job kind for the Skill part of a full forget. */
export const SKILL_FORGET_JOB = "skills.forget";

/** Each full forget is its own job: a second forget later must run again. */
export const skillForgetJobId = (userId: string, nonce: string): string =>
  `${SKILL_FORGET_JOB}:${userId}:${nonce}`;

export interface SkillForgetPayload {
  readonly userId: string;
}
