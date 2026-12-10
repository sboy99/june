import type {
  Channel,
  Envelope,
  IAlerter,
  IAuditLog,
  IClock,
  ILoopRunner,
  IRunRepository,
  IScheduleRepository,
  ISkillInjectionRepository,
  IToolCallRepository,
  ITracer,
  ITraceSpan,
  LoopEvent,
  Message,
  MessageKind,
  ModelMessage,
  NarrowToCeiling,
  Policy,
  Redaction,
  Session,
  SkillMatch,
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
  appendUser(userId: string, sessionId: string, message: RunMessage): Promise<Message>;
  appendAssistant(userId: string, sessionId: string, message: RunMessage): Promise<Message>;
  /** The conversation oldest first; lets a retried delivery see what an earlier attempt stored. */
  history(userId: string, sessionId: string): Promise<readonly Message[]>;
}

/** Builds the model context, with Recall. `ContextBuilder` satisfies it. */
export interface RunContext {
  build(
    history: readonly Message[],
    userMessage: string,
    turn: { readonly envelope: Envelope; readonly parent: ITraceSpan },
  ): Promise<{ readonly messages: readonly ModelMessage[]; readonly skill?: SkillMatch }>;
}

export type RunInputVerdict =
  | { readonly action: "allow"; readonly text: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly message: string };

/** Gate 1 on the prompt and Gate 4 on the reply, as for any Turn. */
export interface RunGates {
  input(content: string, envelope: Envelope): Promise<RunInputVerdict>;
  reply(
    stream: AsyncIterable<LoopEvent>,
    envelope: Envelope,
    turn: { readonly parent: ITraceSpan; onRedactions(redactions: readonly Redaction[]): void },
  ): AsyncIterable<LoopEvent>;
}

export interface RunJobHandlerDeps {
  readonly schedules: IScheduleRepository;
  readonly runs: IRunRepository;
  readonly sessions: RunSessions;
  readonly toolCalls: IToolCallRepository;
  readonly audit: IAuditLog;
  /** Tells the user once when a Run fails or a risky Tool call was denied. */
  readonly alerter: IAlerter;
  readonly tracer: ITracer;
  /** The worker's own Loop (ADR-0006): the `scheduler` Policy applies and no Approval is ever opened. */
  readonly loop: ILoopRunner;
  /** The `scheduler` Policy. */
  readonly policy: Policy;
  readonly context: RunContext;
  /** `narrowToCeiling` from `src/guard`; a Run with a matched Skill runs under its Tool ceiling. */
  readonly narrowToCeiling: NarrowToCeiling;
  /** Stores each Skill injection against the Run's Turn. */
  readonly skillInjections: ISkillInjectionRepository;
  readonly gates: RunGates;
  readonly clock: IClock;
  /** Aborts an in-flight Run when the worker stops. */
  readonly signal?: AbortSignal;
}
