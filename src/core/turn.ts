import type { Envelope } from "./envelope.ts";
import type { LoopEvent, StopReason } from "./loop.ts";
import type { Policy } from "./policy.ts";
import type { Message, Redaction } from "./session.ts";
import type { ToolSpec } from "./tool.ts";
import type { ITraceSpan } from "./trace.ts";

declare const passedGate1: unique symbol;

/** Text Gate 1 passed, with what it redacted. Only `ITurnRunner.admit` makes one. */
export interface AdmittedInput {
  readonly text: string;
  readonly redactions: readonly Redaction[];
  readonly [passedGate1]: true;
}

export type Admission =
  | { readonly action: "allow"; readonly input: AdmittedInput }
  | { readonly action: "deny"; readonly message: string };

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
  /** The smallest summary-and-history budget the next Turn can get. */
  readonly nextHistoryBudget: number;
  /** The Loop ran to its end. */
  readonly completed: boolean;
  /**
   * Gate 2 denials in the Loop, by Tool name. Counted before the call is stored, so one the store
   * failed on is still here.
   */
  readonly deniedCountsByTool: ReadonlyMap<string, number>;
}

export interface TurnExecution {
  /** Rethrows whatever ends the Turn early; what is stored by then stays. */
  readonly events: AsyncGenerator<TurnOutput>;
  report(): TurnReport;
}

/**
 * Runs a Turn in two ordered steps: `admit` applies Gate 1 to the incoming text, and `execute` runs
 * the Turn on the admitted text only. The caller delivers the events and ends the Turn.
 */
export interface ITurnRunner {
  /** Gate 1, traced under `parent`. Nothing is stored; a caller can still reject its request. */
  admit(content: string, envelope: Envelope, parent: ITraceSpan): Promise<Admission>;
  /** Nothing runs until the events are read. */
  execute(turn: TurnInput): TurnExecution;
}
