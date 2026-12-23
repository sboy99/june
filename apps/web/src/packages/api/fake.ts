import { createSessionResponseSchema, type Thread } from "@june/contracts/threads";
import type { JuneClient } from "./client.ts";
import { JuneError } from "./errors.ts";
import { createApprovals } from "./lib/approvals.ts";
import { type FakeClock, systemClock } from "./lib/clock.ts";
import { deliverResult } from "./lib/deliver.ts";
import type { FakeFaults } from "./lib/faults.ts";
import { createMemories } from "./lib/memory.ts";
import { paginate } from "./lib/page.ts";
import { seededRandom } from "./lib/random.ts";
import {
  sampleMemories,
  sampleRuns,
  sampleSchedules,
  sampleThreads,
  sampleTraces,
} from "./lib/sample.ts";
import { createSchedules } from "./lib/schedules.ts";
import { type FakeSeed, seedThreads } from "./lib/seed.ts";
import { createThreadStore, type ThreadRecord, UNTITLED } from "./lib/store.ts";
import { createTraces } from "./lib/traces.ts";
import { createTurns } from "./lib/turns.ts";

export type { FakeClock } from "./lib/clock.ts";
export type { FakeFaults } from "./lib/faults.ts";
export type {
  FakeSeed,
  SeedApproval,
  SeedMemory,
  SeedMessage,
  SeedRun,
  SeedSchedule,
  SeedThread,
  SeedTrace,
} from "./lib/seed.ts";

export interface FakeClientOptions {
  /** What the fake starts from; the prototype's sample data when absent. */
  readonly seed?: FakeSeed;
  readonly clock?: FakeClock;
  /** How many times faster than the prototype it streams; `Infinity` never waits. */
  readonly speed?: number;
  readonly faults?: FakeFaults;
}

const DEFAULT_RANDOM_SEED = 1;

const summary = ({ id, title, lastActivityAt }: ThreadRecord): Thread => ({
  id,
  title,
  lastActivityAt,
});

/** A `JuneClient` that runs in memory, with the prototype's simulated agent behind it. */
export function createFakeClient({
  seed = {},
  clock = systemClock,
  speed = 1,
  faults = {},
}: FakeClientOptions = {}): JuneClient {
  if (!(speed > 0)) throw new JuneError("validation", "speed must be above 0");
  const store = createThreadStore(
    seedThreads(seed.threads ?? sampleThreads(clock.now()), clock.now()),
  );
  const random = seededRandom(seed.random ?? DEFAULT_RANDOM_SEED);
  const counts = new Map<string, number>();
  const nextId = (kind: string) => {
    const count = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, count);
    return `fake-${kind}-${count}`;
  };
  const memories = createMemories(seed.memories ?? sampleMemories(clock.now()), {
    now: clock.now,
    nextId,
  });
  const schedules = createSchedules(
    {
      schedules: seed.schedules ?? sampleSchedules(),
      runs: seed.runs ?? (seed.schedules ? [] : sampleRuns(clock.now())),
    },
    {
      now: clock.now,
      wait: (ms) => clock.sleep(ms / speed),
      random,
      nextId,
      deliver: (sessionId, runId, content) =>
        deliverResult(store, sessionId, runId, content, clock.now()),
    },
  );
  const approvals = createApprovals(seed.approvals ?? [], { now: clock.now, nextId });
  const traces = createTraces(
    seed.traces ?? (seed.threads ? [] : sampleTraces(clock.now())),
    clock.now,
  );
  const turns = createTurns({
    store,
    clock,
    approvals,
    traces,
    speed,
    faults,
    worldOf: (sessionId) => ({
      random,
      now: clock.now,
      memories: memories.all(),
      remember: memories.remember,
      forget: memories.drop,
      schedule: (input) => {
        schedules.create(input, sessionId);
      },
    }),
  });

  return {
    threads: {
      list: async (query = {}) => paginate(store.list().map(summary), query, (t) => t.id),
      create: async () => {
        const { sessionId } = createSessionResponseSchema.parse({
          sessionId: nextId("session"),
        });
        store.add({
          id: sessionId,
          title: UNTITLED,
          lastActivityAt: new Date(clock.now()).toISOString(),
          messages: [],
        });
        return { sessionId };
      },
    },
    messages: {
      list: async (threadId, query = {}) =>
        paginate(store.get(threadId).messages.toReversed(), query, (m) => m.id),
      send: turns.send,
    },
    approvals: approvals.client,
    schedules: schedules.client,
    jobRuns: schedules.jobRuns,
    memory: memories.client,
    traces: traces.client,
    stream: turns.stream,
  };
}
