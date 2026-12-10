/** Where a Skill is in its life. One Version is active at a time; only a person promotes (ADR-0008). */
export type SkillStatus = "draft" | "staged" | "active" | "deprecated";

/** A named procedure owned by one user. The bodies live in git; this is the index row. */
export interface Skill {
  readonly userId: string;
  readonly name: string;
  readonly status: SkillStatus;
  /** The Version number in use, or null while no Version is active. */
  readonly activeVersion: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** How one test fared in a replay, without the Skill (baseline) and with it. */
export interface SkillReplayTestResult {
  readonly test: string;
  readonly baselinePassed: boolean;
  readonly withSkillPassed: boolean;
}

/** The small-model judge's verdict on a Skill body: secrets and scope-widening text. */
export interface SkillJudgement {
  readonly passed: boolean;
  readonly reason: string;
}

/** What staging stored for review: each test run twice, the counts, and the judge's verdict when it ran. */
export interface SkillReplayReport {
  readonly results: readonly SkillReplayTestResult[];
  readonly baselinePassed: number;
  readonly withSkillPassed: number;
  /** Tests the baseline passed and the Skill failed. */
  readonly regressions: number;
  readonly judge: SkillJudgement | null;
}

/** One saved state of a Skill, pointing at one commit. Never edited; rollback adds a new Version. */
export interface SkillVersion {
  readonly userId: string;
  readonly skillName: string;
  /** 1, 2, 3 ... per Skill. */
  readonly version: number;
  readonly gitSha: string;
  /** Tool names the Skill declares it needs (the Tool ceiling). */
  readonly toolCeiling: readonly string[];
  readonly evalScore: number | null;
  /** Staging's replay results, or null before the Version was staged. */
  readonly replay: SkillReplayReport | null;
  /**
   * When a person promoted this Version, or made it active by a rollback. Null or absent means it
   * never was active, so a rollback may not restore it (rule 6, ADR-0008).
   */
  readonly promotedAt?: string | null;
  readonly createdAt: string;
}

/** Data access for Skills and their Versions, scoped by `userId`. */
export interface ISkillRepository {
  /** Creates the Skill or replaces its row. */
  save(skill: Skill): Promise<void>;
  find(userId: string, name: string): Promise<Skill | null>;
  /** Oldest first. */
  listByUser(userId: string): Promise<readonly Skill[]>;
  /** Adds a Version. A second Version with the same number for the Skill is an error. */
  addVersion(version: SkillVersion): Promise<void>;
  /** Records that a person made the Version active. Unknown Version is an error. */
  markPromoted(userId: string, name: string, version: number, promotedAt: string): Promise<void>;
  /** Stores the eval score and replay results of an existing Version. Unknown Version is an error. */
  recordReplay(
    userId: string,
    name: string,
    version: number,
    evalScore: number,
    replay: SkillReplayReport,
  ): Promise<void>;
  /** Oldest first. */
  listVersions(userId: string, name: string): Promise<readonly SkillVersion[]>;
  /** Full forget: removes every Skill and Version row of the user. Returns how many Skills. */
  deleteByUser(userId: string): Promise<number>;
}

/** A Skill's files: relative path to content, e.g. `SKILL.md` and `tests/one.json`. */
export type SkillFiles = Readonly<Record<string, string>>;

/**
 * The git-backed files of Skills. Only the worker holds one that writes; the Sandbox never mounts it.
 * History is never rewritten: a rollback is a new commit.
 */
export interface ISkillStore {
  /** Replaces the Skill's files with `files` in one commit and returns its sha. */
  commitVersion(userId: string, name: string, files: SkillFiles): Promise<string>;
  /** Restores the Skill's files as they were at `sha` in a new commit and returns the new sha. */
  rollback(userId: string, name: string, sha: string): Promise<string>;
  /** The Skill's files at `sha`, or at the newest commit when omitted. Null when there are none. */
  read(userId: string, name: string, sha?: string): Promise<SkillFiles | null>;
  /** Full forget: removes the user's directory. */
  removeUser(userId: string): Promise<void>;
}

/** One Skill put into one Turn's context. Later tickets measure outcomes (Corrections, thumbs-down) against these. */
export interface SkillInjection {
  readonly userId: string;
  /** The Turn: the id of its user message. */
  readonly turnId: string;
  readonly traceId: string;
  readonly skillName: string;
  readonly version: number;
  /** Cosine similarity between the message and the Skill's description. */
  readonly similarity: number;
  readonly injectedAt: string;
}

/** Records which Skill guided which Turn, scoped by `userId`. A full forget of Skills removes these too. */
export interface ISkillInjectionRepository {
  record(injection: SkillInjection): Promise<void>;
  listByTurn(userId: string, turnId: string): Promise<readonly SkillInjection[]>;
}

/** How one Version of a Skill fared: Turns it was injected into, and those Turns a Correction or thumbs-down landed on. */
export interface SkillOutcome {
  readonly skillName: string;
  readonly version: number;
  /** Distinct Turns the Version was injected into. */
  readonly injections: number;
  /** Of those, distinct Turns with a `correction` or `thumbs_down` Feedback. */
  readonly badTurns: number;
}

/** Reads Skill injections joined to Turn Feedback, scoped by `userId`. */
export interface ISkillOutcomeRepository {
  listOutcomes(userId: string): Promise<readonly SkillOutcome[]>;
}
