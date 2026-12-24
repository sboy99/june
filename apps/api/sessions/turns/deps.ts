import type { ContextBuilder } from "@june/context";
import type {
  IAuditLog,
  IClock,
  ILogger,
  ILoopRunner,
  IMetrics,
  ISkillInjectionRepository,
  IToolCallRepository,
  IToolOffer,
  ITraceReader,
  Policy,
} from "@june/core";
import type { Tracer } from "@june/obs";
import type { SessionManager, SessionSummaryTrigger } from "@june/session";

import type { TurnGates } from "./gates.ts";

export interface TurnDeps {
  readonly userId: string;
  readonly sessions: SessionManager;
  readonly loop: ILoopRunner & IToolOffer;
  /** The Policy of the user Principal: which tools are offered and the Loop's budgets. */
  readonly policy: Policy;
  readonly toolCalls: IToolCallRepository;
  readonly context: ContextBuilder;
  /** Queues a `session.summarize` job with the reply when it pushes Turns out of the window. Omit for no summaries. */
  readonly summaryTrigger?: SessionSummaryTrigger;
  /** Stores each Skill injection against its Turn. */
  readonly skillInjections?: ISkillInjectionRepository;
  readonly gates: TurnGates;
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  /** The stored spans, read to stream a Turn's trace steps as it runs. */
  readonly traces: ITraceReader;
  readonly clock: IClock;
  readonly logger?: ILogger;
  /** Receives `turn.latency_ms`. */
  readonly metrics?: IMetrics;
}
