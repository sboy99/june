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
  Policy,
} from "@june/core";
import type { InFlight } from "@june/lifecycle";
import type { Tracer } from "@june/obs";
import type { SessionManager, SessionSummaryTrigger } from "@june/session";

import type { InboundDeps } from "../shared/inbound.ts";
import { type StartedTurn, startTurn, type TurnGates } from "./turns/index.ts";

export interface SessionsDeps extends Pick<InboundDeps, "limiter" | "deduper"> {
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  readonly clock: IClock;
  readonly sessions: SessionManager;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  readonly loop: ILoopRunner & IToolOffer;
  /** Where each Skill injection is stored against its Turn. Omit and nothing is recorded. */
  readonly skillInjections?: ISkillInjectionRepository;
  readonly policy: Policy;
  readonly toolCalls: IToolCallRepository;
  readonly context: ContextBuilder;
  /** Queues a Session summary when a reply pushes Turns out of the window. Omit for no summaries. */
  readonly summaryTrigger?: SessionSummaryTrigger;
  readonly gates: TurnGates;
  /** One line per Turn start, end and failure, bound to the Turn's ids. Omit and nothing is logged. */
  readonly logger?: ILogger;
  /** Receives turn latency. Omit and nothing is measured. */
  readonly metrics?: IMetrics;
  /** Tracks running Turns so shutdown can let them finish or abort them. Omit and none are tracked. */
  readonly inFlight?: InFlight;
}

const API_CHANNEL = "api";

export class SessionsService {
  public constructor(private readonly deps: SessionsDeps) {}

  /** Creates a session for the configured user and returns its id. */
  public async createSession(): Promise<string> {
    const session = await this.deps.sessions.create(this.deps.userId, API_CHANNEL);
    return session.id;
  }

  /** Starts a Turn on an existing session; rejects with a domain reason, never an HTTP status. */
  public sendMessage(
    sessionId: string,
    content: string,
    signal: AbortSignal,
  ): Promise<StartedTurn> {
    return startTurn(this.deps, sessionId, content, signal);
  }
}
