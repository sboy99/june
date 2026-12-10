import type { IClock, IIdGenerator } from "./clock.ts";

/** A clock tests move by hand. */
export interface FakeClock extends IClock {
  /** The current time as epoch ms, for tests that compare numbers. */
  readonly ms: number;
  set(epochMs: number): void;
  advance(ms: number): void;
}

/** A `FakeClock` that starts at `start`, epoch ms or an ISO string. */
export function fakeClock(start: number | string = 0): FakeClock {
  let current = typeof start === "string" ? Date.parse(start) : start;
  return {
    now: () => new Date(current),
    get ms() {
      return current;
    },
    set: (epochMs) => {
      current = epochMs;
    },
    advance: (ms) => {
      current += ms;
    },
  };
}

const TRACE_ID_HEX_LENGTH = 32;

// Shared by every default fake, so two fakes writing to one database never mint the same id.
let sharedCounter = 0;

/**
 * Ids from `source`: a function, or a prefix that counts up (`run-1`, `run-2`) per generator.
 * With no argument the ids are `id-N` from a process-wide counter, so they never collide across fakes.
 * Trace ids count up as 32 hex characters.
 */
export function fakeIds(source?: string | (() => string)): IIdGenerator {
  let counter = 0;
  let traceCounter = 0;
  const next =
    typeof source === "function"
      ? source
      : source === undefined
        ? () => `id-${++sharedCounter}`
        : () => `${source}-${++counter}`;
  return {
    next,
    nextTraceId: () => (++traceCounter).toString(16).padStart(TRACE_ID_HEX_LENGTH, "0"),
  };
}
