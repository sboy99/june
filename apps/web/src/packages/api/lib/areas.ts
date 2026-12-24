/** Everything of the fake that a Turn can see or change, filled from the seed. */
import { createApprovals } from "./approvals.ts";
import type { FakeClock } from "./clock.ts";
import { deliverResult } from "./deliver.ts";
import { approvalChanged, jobChanged, type LiveFeed } from "./live.ts";
import { createMemories } from "./memory.ts";
import { sampleMemories, sampleRuns, sampleSchedules, sampleTraces } from "./sample.ts";
import { createSchedules } from "./schedules.ts";
import type { FakeSeed } from "./seed.ts";
import type { ThreadStore } from "./store.ts";
import { openThread } from "./thread-clients.ts";
import { createTraces } from "./traces.ts";

interface AreaDeps {
  readonly store: ThreadStore;
  readonly clock: FakeClock;
  readonly speed: number;
  readonly random: () => number;
  readonly nextId: (kind: string) => string;
  readonly emit: LiveFeed["emit"];
}

export function createAreas(
  seed: FakeSeed,
  { store, clock, speed, random, nextId, emit }: AreaDeps,
) {
  const { now } = clock;
  const memories = createMemories(seed.memories ?? sampleMemories(now()), {
    now,
    nextId,
    onChange: () => emit({ type: "memory_changed" }),
  });
  const schedules = createSchedules(
    {
      schedules: seed.schedules ?? sampleSchedules(),
      runs: seed.runs ?? (seed.schedules ? [] : sampleRuns(now())),
    },
    {
      now,
      wait: (ms) => clock.sleep(ms / speed),
      random,
      nextId,
      onRun: (run) => run && emit(jobChanged(run)),
      onScheduleChange: () => emit({ type: "schedule_changed" }),
      threads: { has: store.has, open: () => openThread(store, { now, nextId }) },
      deliver: (sessionId, runId, message) =>
        deliverResult(store, sessionId, runId, message, now()),
    },
  );
  const approvals = createApprovals(seed.approvals ?? [], {
    now,
    nextId,
    onChange: (approval) => approval && emit(approvalChanged(approval)),
  });
  const traces = createTraces(seed.traces ?? (seed.threads ? [] : sampleTraces(now())), now);
  return { memories, schedules, approvals, traces };
}
