import type { SkillLifecycleConfig } from "@june/config";
import type { IClock, IIdGenerator } from "@june/core";
import type { LeaseLock } from "@june/jobs";
import type { LifecycleReport } from "@june/memory";
import { LifecycleBusy, LifecycleSweeper } from "@june/memory";
import { reflectionLockName } from "@june/reflection";
import type { SkillLifecycleReport } from "@june/skills";
import { SkillLifecycleBusy, SkillLifecycleSweeper } from "@june/skills";
import {
  type JuneDb,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteSkillOutcomeRepository,
} from "@june/store";

import { createSkillReviewer, type SkillsDeps } from "./skills.ts";

/** The nightly sweep runs once a day. */
export const LIFECYCLE_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface Collaborators {
  readonly db: JuneDb;
  readonly lock: LeaseLock;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface Lifecycle {
  readonly sweeper: LifecycleSweeper;
  /** Sweeps every user in turn. A user whose lock is taken is skipped until the next night. */
  readonly sweepAll: (options: { dryRun: boolean }) => Promise<readonly LifecycleReport[]>;
}

export interface SkillLifecycle {
  readonly sweeper: SkillLifecycleSweeper;
  /** Sweeps every user in turn. A user whose lock is taken is skipped until the next night. */
  readonly sweepAll: (options: { dryRun: boolean }) => Promise<readonly SkillLifecycleReport[]>;
}

interface SkillLifecycleCollaborators extends Collaborators {
  readonly skills: SkillsDeps;
  readonly config: SkillLifecycleConfig;
}

/** Builds the `SkillLifecycleSweeper`: outcomes from the real store, deprecation through the worker's `SkillReviewer`. */
export function createSkillLifecycle({
  db,
  lock,
  clock,
  ids,
  skills,
  config,
}: SkillLifecycleCollaborators): SkillLifecycle {
  const sweeper = new SkillLifecycleSweeper({
    skills: skills.repository,
    outcomes: new SqliteSkillOutcomeRepository(db),
    reviewer: createSkillReviewer(skills, clock),
    lock,
    config,
    clock,
  });
  const messages = new SqliteMessageRepository(db);
  const sweepAll: SkillLifecycle["sweepAll"] = async (options) => {
    const reports: SkillLifecycleReport[] = [];
    for (const userId of await messages.listUserIds()) {
      try {
        reports.push((await sweeper.sweep(userId, options)).report);
      } catch (error) {
        if (!(error instanceof SkillLifecycleBusy)) throw error;
      }
    }
    return reports;
  };
  return { sweeper, sweepAll };
}

/** Builds the `LifecycleSweeper` over the real store; it also holds each user's Reflection lock while it runs. */
export function createLifecycle({ db, lock, clock, ids }: Collaborators): Lifecycle {
  const sweeper = new LifecycleSweeper({
    repo: new SqliteMemoryRepository(db),
    lock,
    alsoHold: (userId) => [reflectionLockName(userId)],
    clock,
    ids,
  });
  const messages = new SqliteMessageRepository(db);
  const sweepAll: Lifecycle["sweepAll"] = async (options) => {
    const reports: LifecycleReport[] = [];
    for (const userId of await messages.listUserIds()) {
      try {
        reports.push((await sweeper.sweep(userId, options)).report);
      } catch (error) {
        if (!(error instanceof LifecycleBusy)) throw error;
      }
    }
    return reports;
  };
  return { sweeper, sweepAll };
}
