/** How a finished Turn went. Thumbs come from the user; the rest are inferred by the worker. */
export type FeedbackKind = "thumbs_up" | "thumbs_down" | "correction" | "re_ask" | "abandon";

/** Feedback on one Turn. Timestamps are ISO UTC strings. */
export interface Feedback {
  readonly id: string;
  readonly userId: string;
  readonly turnId: string;
  readonly kind: FeedbackKind;
  readonly createdAt: string;
}

/** Data access for Feedback, scoped by `userId`. */
export interface IFeedbackRepository {
  insert(feedback: Feedback): Promise<void>;
  /** Oldest first. */
  listByTurn(userId: string, turnId: string): Promise<readonly Feedback[]>;
  /** Feedback created at or after `since` (ISO UTC), oldest first. */
  listSince(userId: string, since: string): Promise<readonly Feedback[]>;
  /** Removes every Feedback row of the user (full forget). Returns how many. */
  deleteByUser(userId: string): Promise<number>;
}

/**
 * Relationship state, one row per user. Mood is stored as last set; decay toward 0 happens on read
 * from `moodAt`. It changes tone only and is never an input to Gate 2 or Policy.
 */
export interface Affect {
  readonly userId: string;
  /** 0 to 1. */
  readonly rapport: number;
  /** 0 to 1. */
  readonly trust: number;
  /** -1 to 1. */
  readonly mood: number;
  readonly moodAt: string;
  /** The Turns behind the last change. */
  readonly causeTurnIds: readonly string[];
  readonly updatedAt: string;
}

/** Data access for Affect, scoped by `userId`. */
export interface IAffectRepository {
  get(userId: string): Promise<Affect | null>;
  /** Creates the user's row or replaces it. */
  save(affect: Affect): Promise<void>;
  /** Reset and full forget: removes the row. False when there was none. */
  delete(userId: string): Promise<boolean>;
  /**
   * Moves rapport by `step` (clamped to 0..1) in one atomic write, creating neutral Affect when there
   * is none, and records `cycleKey`. A second call with the same key (a Reflection retry) changes
   * nothing and returns false. Trust, mood and the cause Turns are left alone.
   */
  moveRapport(userId: string, step: number, cycleKey: string, at: string): Promise<boolean>;
}

export type ReflectionRunStatus = "running" | "done" | "failed";

/** What a Reflection changed: Memory ids only, never content. */
export interface ReflectionDiff {
  readonly added: readonly string[];
  readonly superseded: readonly string[];
  readonly forgotten: readonly string[];
}

/** One Reflection over one Window. `key` hashes the user, Window and input Memory ids. */
export interface ReflectionRun {
  readonly id: string;
  readonly userId: string;
  /** Idempotency key, unique per user. */
  readonly key: string;
  readonly status: ReflectionRunStatus;
  /** Null until the run finishes `done`. */
  readonly diff: ReflectionDiff | null;
  readonly error: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

export interface ReflectionRunOutcome {
  readonly status: Exclude<ReflectionRunStatus, "running">;
  readonly diff: ReflectionDiff | null;
  readonly error: string | null;
  readonly finishedAt: string;
}

/** Data access for Reflection runs, scoped by `userId`. */
export interface IReflectionRunRepository {
  /** Inserts the run; false, changing nothing, when the user already has a run with that key. */
  start(run: ReflectionRun): Promise<boolean>;
  findByKey(userId: string, key: string): Promise<ReflectionRun | null>;
  findById(userId: string, id: string): Promise<ReflectionRun | null>;
  /** Newest first. */
  listByUser(userId: string): Promise<readonly ReflectionRun[]>;
  /** False when the run is unknown, another user's, or already finished. */
  finish(userId: string, id: string, outcome: ReflectionRunOutcome): Promise<boolean>;
}

/**
 * What the Context builder reads: one short tone hint for the user, or null for a user with no
 * Affect. The hint has no numbers. Never an input to Gate 2 or Policy.
 */
export interface IToneSource {
  toneHint(userId: string): Promise<string | null>;
}
