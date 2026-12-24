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
  StopReason,
  ToolSelection,
  ToolSpec,
} from "@june/core";

export type InputGateResult =
  | { readonly action: "allow"; readonly text: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly message: string };

/** What a reply guard needs from its Turn: the span to nest under and a sink for what it redacted. */
export interface ReplyTurn {
  readonly parent: ITraceSpan;
  onRedactions(redactions: readonly Redaction[]): void;
}

/**
 * Seams for the guardrails. `input` is Gate 1: runs before anything is stored.
 * `reply` is Gate 4: wraps the Turn's whole event stream, so one guard covers the text of every
 * Step in order. Non-text events pass through; text is held back and redacted.
 */
export interface TurnGates {
  input(content: string, envelope: Envelope): Promise<InputGateResult>;
  reply(
    stream: AsyncIterable<LoopEvent>,
    envelope: Envelope,
    turn: ReplyTurn,
  ): AsyncIterable<LoopEvent>;
}

declare const passedGate1: unique symbol;

/** Text Gate 1 passed, with what it redacted. Only `admit` makes one. */
export interface AdmittedInput {
  readonly text: string;
  readonly redactions: readonly Redaction[];
  readonly [passedGate1]: true;
}

export type Admission =
  | { readonly action: "allow"; readonly input: AdmittedInput }
  | { readonly action: "deny"; readonly message: string };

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
export interface TurnContext {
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
  readonly context: TurnContext;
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

export interface TurnInput {
  readonly envelope: Envelope;
  readonly input: AdmittedInput;
  /** The Session before this Turn, oldest first. */
  readonly history: readonly Message[];
  /** The Policy of the Turn's Principal. */
  readonly policy: Policy;
  readonly signal: AbortSignal;
  /** The span the Turn's work nests under. */
  readonly parent: ITraceSpan;
}

/** What a Turn produces: its id and offered tools once, before every Loop event. */
export type TurnOutput =
  | {
      readonly type: "turn_started";
      readonly turnId: string;
      /** Empty when the context build selected no tools. */
      readonly tools: readonly ToolSpec[];
    }
  | LoopEvent;

/** What the Turn has done so far; final once its events are drained or have thrown. */
export interface TurnReport {
  /** The stored user message; absent when the Turn ended before storing it. */
  readonly userMessage: Message | undefined;
  /** The reply text as Gate 4 let it through. */
  readonly content: string;
  /** What Gate 4 redacted from the reply, summed per kind. */
  readonly redactions: readonly Redaction[];
  readonly stopReason: StopReason;
  readonly nextHistoryBudget: number;
  /** The Loop ran to its end. */
  readonly completed: boolean;
  readonly aborted: boolean;
}

export interface TurnExecution {
  /** Rethrows whatever ends the Turn early; what is stored by then stays. */
  readonly events: AsyncGenerator<TurnOutput>;
  report(): TurnReport;
}
