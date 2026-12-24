import type {
  Channel,
  IAlerter,
  IAuditLog,
  IClock,
  IRunRepository,
  IScheduleRepository,
  ITracer,
  ITurnRunner,
  Message,
  MessageKind,
  Policy,
  Redaction,
  Session,
} from "@june/core";

/** What the Run handler needs to store a message. `SessionManager` satisfies it. */
export interface RunMessage {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly traceId: string;
  readonly kind?: MessageKind;
}

/** Sessions for Runs and the origin Session. `SessionManager` satisfies it. */
export interface RunSessions {
  create(userId: string, channel: Channel): Promise<Session>;
  appendAssistant(userId: string, sessionId: string, message: RunMessage): Promise<Message>;
  /** The conversation oldest first; lets a retried delivery see what an earlier attempt stored. */
  history(userId: string, sessionId: string): Promise<readonly Message[]>;
}

export interface RunJobHandlerDeps {
  readonly schedules: IScheduleRepository;
  readonly runs: IRunRepository;
  readonly sessions: RunSessions;
  readonly audit: IAuditLog;
  /** Tells the user once when a Run fails or a risky Tool call was denied. */
  readonly alerter: IAlerter;
  readonly tracer: ITracer;
  /** Runs the Turn over the worker's own Loop (ADR-0006), which never opens an Approval. */
  readonly turns: ITurnRunner;
  /** The `scheduler` Policy. */
  readonly policy: Policy;
  readonly clock: IClock;
  /** Aborts an in-flight Run when the worker stops. */
  readonly signal?: AbortSignal;
}
