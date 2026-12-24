import { createInboundDeduper } from "@app/api/shared/idempotency.ts";
import { loadInboundConfig, loadSkillLifecycleConfig } from "@june/config";
import { type IClock, type IIdGenerator, safeErrorText } from "@june/core";
import type { LeaseLock } from "@june/jobs";
import { TICK_INTERVAL_MS } from "@june/scheduler";
import type { JuneDb } from "@june/store";

import { every } from "./every.ts";
import { createLifecycle, createSkillLifecycle, LIFECYCLE_INTERVAL_MS } from "./lifecycle.ts";
import { createLiveEventSweep } from "./live-events.ts";
import { createTraceSweep } from "./traces.ts";
import { log, logCount } from "./worker-log.ts";
import type { Worker } from "./worker-types.ts";

export type Sweep = () => Promise<void>;

const BACKFILL_INTERVAL_MS = 60_000;

/** The periodic sweeps this worker runs, each at most once per its interval; features that are off have none. */
export function buildSweeps(
  worker: Pick<Worker, "scheduler" | "reflection" | "feedback" | "skills" | "reindex">,
  db: JuneDb,
  lock: LeaseLock,
  clock: IClock,
  ids: IIdGenerator,
): readonly Sweep[] {
  const { scheduler, reflection, feedback, skills, reindex } = worker;
  const lifecycle = createLifecycle({ db, lock, clock, ids });
  const sweeps: Sweep[] = [
    createLiveEventSweep(db, clock),
    createTraceSweep(db, clock),
    every(
      LIFECYCLE_INTERVAL_MS,
      async () =>
        log(`lifecycle swept ${(await lifecycle.sweepAll({ dryRun: false })).length} user(s)`),
      { clock, firstAfterMs: LIFECYCLE_INTERVAL_MS },
    ),
  ];
  // Idempotency keys past their TTL are already ignored when claimed; this daily sweep only deletes them.
  const dedupe = createInboundDeduper(db, clock, loadInboundConfig().idempotencyTtlMs);
  sweeps.push(
    every(
      LIFECYCLE_INTERVAL_MS,
      async () => logCount("idempotency keys pruned:", await dedupe.prune()),
      { clock, firstAfterMs: LIFECYCLE_INTERVAL_MS },
    ),
  );
  if (reindex) sweeps.push(every(BACKFILL_INTERVAL_MS, backfillVectors(reindex), { clock }));
  if (skills) {
    const skillLifecycle = createSkillLifecycle({
      db,
      lock,
      clock,
      ids,
      skills,
      config: loadSkillLifecycleConfig(),
    });
    sweeps.push(
      every(
        LIFECYCLE_INTERVAL_MS,
        async () => {
          const reports = await skillLifecycle.sweepAll({ dryRun: false });
          logCount(
            "skill lifecycle deprecated:",
            reports.reduce((sum, r) => sum + r.deprecated.length, 0),
          );
        },
        { clock, firstAfterMs: LIFECYCLE_INTERVAL_MS },
      ),
    );
  }
  if (scheduler)
    sweeps.push(
      every(
        TICK_INTERVAL_MS,
        async () => logCount("scheduler queued runs:", await scheduler.tick()),
        { clock },
      ),
    );
  if (reflection) {
    sweeps.push(
      every(
        TICK_INTERVAL_MS,
        async () => logCount("reflection queued runs:", await reflection.trigger.sweep()),
        { clock },
      ),
    );
  }
  if (feedback) {
    sweeps.push(
      every(
        TICK_INTERVAL_MS,
        async () => logCount("feedback recorded abandons:", await feedback.abandon.sweep()),
        { clock },
      ),
    );
  }
  return sweeps;
}

/** A failure (the embedder is still down) is logged and retried next interval; it must not stop the poll loop. */
function backfillVectors(reindex: NonNullable<Worker["reindex"]>): Sweep {
  return async () => {
    try {
      logCount("memory vectors backfilled:", await reindex.backfill());
    } catch (error) {
      log(`memory vector backfill failed: ${safeErrorText(error)}`);
    }
  };
}
