import { createSessionResponseSchema, type Thread } from "@june/contracts/threads";
import type { JuneClient } from "./client.ts";
import { JuneError } from "./errors.ts";
import { type FakeClock, systemClock } from "./lib/clock.ts";
import type { FakeFaults } from "./lib/faults.ts";
import { paginate } from "./lib/page.ts";
import { seededRandom } from "./lib/random.ts";
import { sampleThreads } from "./lib/sample.ts";
import { type FakeSeed, seedThreads } from "./lib/seed.ts";
import { createThreadStore, type ThreadRecord, UNTITLED } from "./lib/store.ts";
import { createTurns } from "./lib/turns.ts";

export type { FakeClock } from "./lib/clock.ts";
export type { FakeFaults } from "./lib/faults.ts";
export type { FakeSeed, SeedMessage, SeedThread } from "./lib/seed.ts";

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
  const turns = createTurns({ store, clock, random, speed, faults });
  let created = 0;

  return {
    threads: {
      list: async (query = {}) => paginate(store.list().map(summary), query, (t) => t.id),
      create: async () => {
        created += 1;
        const { sessionId } = createSessionResponseSchema.parse({
          sessionId: `fake-session-${created}`,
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
    stream: turns.stream,
  };
}
