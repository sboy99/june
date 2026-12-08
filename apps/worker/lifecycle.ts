import type { LifecycleReport } from "@june/memory";
import { LifecycleBusy, LifecycleSweeper } from "@june/memory";
import type { LeaseLock } from "@june/jobs";
import { reflectionLockName } from "@june/reflection";
import { SqliteMemoryRepository, SqliteMessageRepository, type JuneDb } from "@june/store";

/** The nightly sweep runs once a day. */
export const LIFECYCLE_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface Collaborators {
  readonly db: JuneDb;
  readonly lock: LeaseLock;
  readonly clock: () => number;
}

export interface Lifecycle {
  readonly sweeper: LifecycleSweeper;
  /** Sweeps every user in turn. A user whose lock is taken is skipped until the next night. */
  readonly sweepAll: (options: { dryRun: boolean }) => Promise<readonly LifecycleReport[]>;
}

/** Builds the `LifecycleSweeper` over the real store; it also holds each user's Reflection lock while it runs. */
export function createLifecycle({ db, lock, clock }: Collaborators): Lifecycle {
  const sweeper = new LifecycleSweeper({
    repo: new SqliteMemoryRepository(db),
    lock,
    alsoHold: (userId) => [reflectionLockName(userId)],
    clock,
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
