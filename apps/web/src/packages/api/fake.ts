import type { JuneClient } from "./client.ts";
import { JuneError } from "./errors.ts";
import { createAreas } from "./lib/areas.ts";
import { type FakeClock, systemClock } from "./lib/clock.ts";
import type { FakeFaults } from "./lib/faults.ts";
import { createLiveFeed, messageStored } from "./lib/live.ts";
import { createNextId } from "./lib/next-id.ts";
import { seededRandom } from "./lib/random.ts";
import { sampleThreads } from "./lib/sample.ts";
import type { FakeTurn } from "./lib/scripted.ts";
import { type FakeSeed, seedThreads } from "./lib/seed.ts";
import { createThreadStore } from "./lib/store.ts";
import { threadClients } from "./lib/thread-clients.ts";
import { createTurns } from "./lib/turns.ts";

export type { FakeClock } from "./lib/clock.ts";
export type { FakeFaults } from "./lib/faults.ts";
export type { FakeTurn } from "./lib/scripted.ts";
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
  /** Turns that run as written when sent their message. */
  readonly turns?: readonly FakeTurn[];
}

const DEFAULT_RANDOM_SEED = 1;

/** A `JuneClient` that runs in memory, with the prototype's simulated agent behind it. */
export function createFakeClient({
  seed = {},
  clock = systemClock,
  speed = 1,
  faults = {},
  turns: scripted = [],
}: FakeClientOptions = {}): JuneClient {
  if (!(speed > 0)) throw new JuneError("validation", "speed must be above 0");
  const { now } = clock;
  const live = createLiveFeed();
  const seeded = seedThreads(seed.threads ?? sampleThreads(now()), now());
  const store = createThreadStore(seeded, (id, message) => live.emit(messageStored(id, message)));
  const random = seededRandom(seed.random ?? DEFAULT_RANDOM_SEED);
  const nextId = createNextId();
  const areas = createAreas(seed, { store, clock, speed, random, nextId, emit: live.emit });
  const { memories, schedules, approvals, traces } = areas;
  const turns = createTurns({
    store,
    clock,
    approvals,
    traces,
    speed,
    faults,
    scripted,
    worldOf: (sessionId) => ({
      random,
      now,
      memories: memories.all(),
      remember: memories.remember,
      forget: memories.drop,
      schedule: (input) => {
        schedules.create(input, sessionId);
      },
    }),
  });
  const { threads, listMessages } = threadClients(store, { now, nextId });

  return {
    threads,
    messages: { list: listMessages, send: turns.send },
    approvals: approvals.client,
    schedules: schedules.client,
    jobRuns: schedules.jobRuns,
    memory: memories.client,
    traces: traces.client,
    stream: turns.stream,
    attach: turns.attach,
    cancel: turns.cancel,
    events: live.subscribe,
  };
}
