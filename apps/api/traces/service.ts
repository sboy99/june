import type { tracedRunSchema, traceSchema } from "@june/contracts/traces";
import type { z } from "zod";

import { readSteps, type StepsSource } from "./read-steps.ts";

export type TracesDeps = StepsSource;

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
      prompt,
      startedAt,
    }));
  }

  /** Null for an unknown trace and for another user's. */
  public async getTrace(traceId: string): Promise<z.input<typeof traceSchema> | null> {
    const steps = await readSteps(this.deps, traceId);
    return steps && [...steps];
  }
}
