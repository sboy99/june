import type {
  Envelope,
  IClock,
  ILoopRunner,
  ISkillInjectionRepository,
  IToolCallRepository,
  ITraceSpan,
  LoopEvent,
  Message,
  ModelMessage,
  NarrowToCeiling,
  Policy,
  Redaction,
  SkillMatch,
  ToolSelection,
  ToolSpec,
} from "@june/core";

export type InputGateResult =
  | { readonly action: "allow"; readonly text: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly message: string };

/** What an input guard needs from its Turn: the span to nest under. */
export interface InputTurn {
  readonly parent: ITraceSpan;
}

/** What a reply guard needs from its Turn: the span to nest under and a sink for what it redacted. */
export interface ReplyTurn extends InputTurn {
  onRedactions(redactions: readonly Redaction[]): void;
}

/**
 * Seams for the guardrails. The production Gates 1 and 4 record their own span and verdict under the
 * Turn's parent span, so no caller does; pass-through Gates record nothing. `input` is Gate 1: runs before anything is stored.
 * `reply` is Gate 4: wraps the Turn's whole event stream, so one guard covers the text of every
 * Step in order. Non-text events pass through; text is held back and redacted.
 */
export interface TurnGates {
  input(content: string, envelope: Envelope, turn: InputTurn): Promise<InputGateResult>;
  reply(
    stream: AsyncIterable<LoopEvent>,
    envelope: Envelope,
    turn: ReplyTurn,
  ): AsyncIterable<LoopEvent>;
}

/** The tools a context build selected, with "Skill wins" already applied. */
export interface SelectedTools {
  readonly policy: Policy;
  readonly selection: ToolSelection;
  readonly specs: readonly ToolSpec[];
}

export interface TurnContextResult {
  readonly messages: readonly ModelMessage[];
  readonly skill?: SkillMatch;
  /** Absent when the build has no tool step: the Loop then selects on its last user message. */
  readonly tools?: SelectedTools;
  /** The smallest summary-and-history budget the next Turn can get. */
  readonly nextHistoryBudget: number;
}

/** Builds the model context. `ContextBuilder` satisfies it. */
export interface TurnContextBuilder {
  build(
    history: readonly Message[],
    userMessage: string,
    turn: { readonly envelope: Envelope; readonly parent: ITraceSpan; readonly policy: Policy },
  ): Promise<TurnContextResult>;
}

/** Stores the Turn's user message. `SessionManager` satisfies it. */
export interface TurnSessions {
  appendUser(
    userId: string,
    sessionId: string,
    message: {
      readonly content: string;
      readonly redactions: readonly Redaction[];
      readonly traceId: string;
    },
    /** The Turn's span, for an adapter that traces the write. */
    parent: ITraceSpan,
  ): Promise<Message>;
}

export interface TurnRunnerDeps {
  readonly context: TurnContextBuilder;
  readonly sessions: TurnSessions;
  readonly gates: TurnGates;
  readonly loop: ILoopRunner;
  readonly toolCalls: IToolCallRepository;
  /** Stores each Skill injection against its Turn. Omit and nothing is recorded. */
  readonly skillInjections?: ISkillInjectionRepository;
  /** Narrows a Grant to a Skill's Tool ceiling, when the context build selected no tools. */
  readonly narrowToCeiling: NarrowToCeiling;
  readonly clock: IClock;
}
