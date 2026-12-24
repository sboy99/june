import type { TraceId } from "@june/contracts/ids";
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
import { inOrder, type PlannedTraceSteps } from "./trace-steps.ts";

interface Trace extends TracedRun {
  readonly steps: readonly TraceStep[];
}

export type TracedTurn = {
  readonly id: string;
  readonly sessionId: string;
  readonly prompt: string;
};

/** The trace of a Turn under way. */
export interface TurnTrace {
  readonly planned: PlannedTraceSteps;
  /** Every step as it stands before the Turn has begun on any. */
  readonly pending: readonly TraceStep[];
  /** Marks a step as under way, and returns it as it then stands. */
  run(traceStep: TraceStep): TraceStep;
  /** Marks a step as ended, as planned unless `patch` says otherwise. */
  finish(traceStep: TraceStep, patch?: Partial<TraceStep>): TraceStep;
  /** The Turn is over: steps it never reached go, and one it was on did not succeed. */
  close(): void;
}

/** A step not yet ended says nothing of how it went. */
const unended = (
  { code: _, ...traceStep }: TraceStep,
  status: "pending" | "running",
): TraceStep => ({
  ...traceStep,
  status,
  rows: [],
});

function createTurnTrace(
  planned: PlannedTraceSteps,
  write: (traceSteps: readonly TraceStep[]) => void,
) {
  const pending = inOrder(planned).map((traceStep) => unended(traceStep, "pending"));
  let traceSteps = pending;
  let open = true;
  const put = (next: TraceStep) => {
    if (!open) return next;
    traceSteps = traceSteps.map((traceStep) => (traceStep.id === next.id ? next : traceStep));
    write(traceSteps);
    return next;
  };
  write(traceSteps);

  return {
    planned,
    pending,
    run: (traceStep: TraceStep) => put(unended(traceStep, "running")),
    finish: (traceStep: TraceStep, patch: Partial<TraceStep> = {}) =>
      put({ ...traceStep, ...patch }),
    close: () => {
      if (!open) return;
      open = false;
      // The ask, planned as denied, is the one step that can end a Turn unanswered.
      const unanswered = planned.ask?.id;
      write(
        traceSteps
          .filter((traceStep) => traceStep.status !== "pending")
          .map((traceStep): TraceStep => {
            if (traceStep.status !== "running") return traceStep;
            return { ...traceStep, status: traceStep.id === unanswered ? "denied" : "fail" };
          }),
      );
    },
  } satisfies TurnTrace;
}

export function createTraces(seeds: readonly SeedTrace[], now: () => number) {
  const toTrace = ({ steps, startedAt = new Date(now()).toISOString(), ...fields }: SeedTrace) => ({
    ...check(tracedRunSchema, { ...fields, startedAt }, "invalid trace"),
    steps: check(traceSchema, steps, "invalid trace"),
  });
  const traces = createCollection<Trace>(seeds.map(toTrace), "trace");

  return {
    /** Traces a Turn from its start: it is listed and read at once. */
    open(turn: TracedTurn, planned: PlannedTraceSteps): TurnTrace {
      const trace = toTrace({ ...turn, steps: [] });
      traces.add(trace);
      return createTurnTrace(planned, (traceSteps) =>
        traces.replace({ ...trace, steps: traceSteps }),
      );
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
