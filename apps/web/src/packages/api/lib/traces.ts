import type { TraceId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import {
  type TracedRun,
  type TraceStep,
  tracedRunSchema,
  traceSchema,
} from "@june/contracts/traces";
import type { TraceQuery } from "../client.ts";
import { check } from "./check.ts";
import { createCollection } from "./collection.ts";
import type { SeedTrace } from "./seed.ts";
import { traceSteps } from "./trace-steps.ts";

interface Trace extends TracedRun {
  readonly steps: readonly TraceStep[];
}

export interface TracedTurn {
  readonly id: string;
  readonly sessionId: string;
  readonly prompt: string;
  readonly events: readonly StreamEvent[];
}

export function createTraces(seeds: readonly SeedTrace[], now: () => number) {
  const toTrace = ({ steps, startedAt = new Date(now()).toISOString(), ...fields }: SeedTrace) => ({
    ...check(tracedRunSchema, { ...fields, startedAt }, "invalid trace"),
    steps: check(traceSchema, steps, "invalid trace"),
  });
  const traces = createCollection<Trace>(seeds.map(toTrace), "trace");

  return {
    record({ events, ...turn }: TracedTurn, plan: Parameters<typeof traceSteps>[3]): void {
      traces.add(toTrace({ ...turn, steps: traceSteps(turn.id, turn.prompt, events, plan) }));
    },
    client: {
      list: async ({ sessionId }: TraceQuery = {}): Promise<TracedRun[]> =>
        traces
          .list()
          .filter((trace) => !sessionId || trace.sessionId === sessionId)
          .toReversed()
          .toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
          .map(({ steps: _, ...trace }) => trace),
      get: async (id: TraceId): Promise<TraceStep[]> => [...traces.get(id).steps],
    },
  };
}
