import type { ContextBuilder } from "@june/context";
import type {
  IAuditLog,
  IClock,
  ILogger,
  ILoopRunner,
  IMetrics,
  ISessionReader,
  ISkillInjectionRepository,
  IToolCallRepository,
  IToolOffer,
  ITraceReader,
  Policy,
  SessionPosition,
} from "@june/core";
import type { InFlight } from "@june/lifecycle";
import type { Tracer } from "@june/obs";
import { type SessionManager, SessionNotFound, type SessionSummaryTrigger } from "@june/session";
import type { TurnRunner } from "@june/turn";

import type { InboundDeps } from "../shared/inbound.ts";
import type { TurnTiming } from "./live-turns.ts";
import { createTurnRunner, type StartedTurn, startTurn, type TurnGates } from "./turns";
import { type MessageView, type ThreadView, toMessageViews, toThreadView } from "./views.ts";

export interface SessionsDeps extends Pick<InboundDeps, "limiter" | "deduper"> {
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  readonly clock: IClock;
  readonly sessions: SessionManager;
  /** Paged reads for the Session list and history. */
  readonly history: ISessionReader;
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
  /** The stored spans, read to stream a Turn's trace steps as it runs. */
  readonly traces: ITraceReader;
  /** One line per Turn start, end and failure, bound to the Turn's ids. Omit and nothing is logged. */
  readonly logger?: ILogger;
  /** Receives turn latency. Omit and nothing is measured. */
  readonly metrics?: IMetrics;
  /** Tracks running Turns so shutdown can let them finish or abort them. Omit and none are tracked. */
  readonly inFlight?: InFlight;
  /** How long a dropped Turn waits for a reader, and a finished one is kept. */
  readonly turnTiming?: TurnTiming;
}

const API_CHANNEL = "api";

export interface SessionPage {
  readonly items: readonly ThreadView[];
  /** The last item's position when more follow. */
  readonly next: SessionPosition | null;
}

export interface MessagePage {
  readonly items: readonly MessageView[];
  /** The last item's id when more follow. */
  readonly nextCursor: string | null;
}

export type ListedMessages =
  | { readonly ok: true; readonly page: MessagePage }
  | { readonly ok: false; readonly reason: "session_not_found" | "cursor_not_found" };

export class SessionsService {
  constructor(
    private readonly deps: SessionsDeps,
    private readonly turns: TurnRunner = createTurnRunner(deps),
  ) {}

  /** Creates a session for the configured user and returns its id. */
  public async createSession(): Promise<string> {
    const session = await this.deps.sessions.create(this.deps.userId, API_CHANNEL);
    return session.id;
  }

  /** One page of the configured user's Sessions, last activity first. */
  public async listSessions(after: SessionPosition | null, limit: number): Promise<SessionPage> {
    // One past the page tells whether another follows.
    const rows = await this.deps.history.listSessions(this.deps.userId, {
      after,
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page.at(-1) : undefined;
    return {
      items: page.map(toThreadView),
      next: last ? { lastActivityAt: last.lastActivityAt, id: last.id } : null,
    };
  }

  /** One page of a Session's messages, newest first, with their Tool calls. */
  public async listMessages(
    sessionId: string,
    beforeId: string | null,
    limit: number,
  ): Promise<ListedMessages> {
    const { history, userId, sessions } = this.deps;
    try {
      await sessions.get(userId, sessionId);
    } catch (error) {
      if (error instanceof SessionNotFound) return { ok: false, reason: "session_not_found" };
      throw error;
    }
    const rows = await history.listMessagesNewestFirst(userId, sessionId, {
      beforeId,
      limit: limit + 1,
    });
    if (rows === null) return { ok: false, reason: "cursor_not_found" };
    const page = rows.slice(0, limit);
    // A Turn can straddle pages, so its messages are read whole.
    const turns = await history.listMessagesByTrace(userId, sessionId, [
      ...new Set(page.map((message) => message.traceId)),
    ]);
    const turnIds = turns.filter((message) => message.role === "user").map((message) => message.id);
    const calls = await history.listToolCalls(userId, sessionId, turnIds);
    return {
      ok: true,
      page: {
        items: toMessageViews(page, turns, calls),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      },
    };
  }

  /** Starts a Turn on an existing session; rejects with a domain reason, never an HTTP status. */
  public sendMessage(
    sessionId: string,
    content: string,
    signal: AbortSignal,
  ): Promise<StartedTurn> {
    return startTurn(this.deps, this.turns, sessionId, content, signal);
  }
}
