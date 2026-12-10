import type { Envelope, ITraceSpan, LoopEvent, Redaction } from "@june/core";

export type InputGateResult =
  | {
      readonly action: "allow";
      readonly text: string;
      readonly redactions: readonly Redaction[];
    }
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
