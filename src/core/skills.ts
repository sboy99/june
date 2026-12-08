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
