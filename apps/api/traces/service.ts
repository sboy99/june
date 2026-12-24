import type { tracedRunSchema, traceSchema } from "@june/contracts/traces";
import type { z } from "zod";

import { readTraceSteps, type TraceStepsSource } from "./read-trace-steps.ts";

export type TracesDeps = TraceStepsSource;

/** How a blocked Turn is listed: nothing is stored of what the user sent. */
const BLOCKED_PROMPT = "Message blocked at Gate 1.";

/** The most Turns one list holds. */
const LIST_LIMIT = 100;

/** The read model over the stored spans (ADR-0017). It writes nothing. */
export class TracesService {
  constructor(private readonly deps: TracesDeps) {}

  /** The configured user's traced Turns, newest first. */
  public async listTraces(sessionId?: string): Promise<readonly z.input<typeof tracedRunSchema>[]> {
    const turns = await this.deps.traces.listTurns(this.deps.userId, {
      ...(sessionId === undefined ? {} : { sessionId }),
      limit: LIST_LIMIT,
    });
    return turns.map(({ traceId, sessionId: id, prompt, startedAt }) => ({
      id: traceId,
      sessionId: id,
      prompt: prompt ?? BLOCKED_PROMPT,
      startedAt,
    }));
  }

  /** Null for an unknown trace and for another user's. */
  public async getTrace(traceId: string): Promise<z.input<typeof traceSchema> | null> {
    const traceSteps = await readTraceSteps(this.deps, traceId);
    return traceSteps && [...traceSteps];
  }
}
