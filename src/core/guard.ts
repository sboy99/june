import type { Envelope } from "./envelope.ts";
import type { GateId } from "./events.ts";
import type { MemoryOp } from "./memory.ts";
import type { ToolRule } from "./policy.ts";
import type { Redaction } from "./session.ts";
import type { ToolArgs, ToolCall } from "./tool.ts";

/** Gate 2 verdicts also carry the args in their stored form: secrets and PII redacted, never raw. */
export interface RedactedToolArgs {
  readonly redactedArgs?: ToolArgs;
}

export type GuardVerdict =
  | ({
      readonly action: "allow";
      /** Gate 2: what was redacted from the args of an allowed call; absent when nothing was. */
      readonly redactions?: readonly Redaction[];
    } & RedactedToolArgs)
  | {
      readonly action: "redact";
      readonly content: string;
      readonly redactions: readonly Redaction[];
    }
  | ({ readonly action: "ask"; readonly reason: string } & RedactedToolArgs)
  | ({ readonly action: "deny"; readonly reason: string } & RedactedToolArgs);

/** A Gate's decision as a trace holds it; an allow that redacted anything is `redact`. */
export type GateVerdict = GuardVerdict["action"];

export interface GuardInput {
  readonly gate: GateId;
  readonly envelope: Envelope;
  /** With `toolCall`, the canonical JSON of the call (sorted keys), so audit hashing stays one code path. */
  readonly content: string;
  /** Present when the Gate checks a Tool call (Gate 2). */
  readonly toolCall?: ToolCall;
  /** Present when the Gate checks a Memory write (Gate 3); `content` is then the Memory's content. */
  readonly memoryOp?: MemoryOp;
  /** Gate 2: the Grant the calling Loop runs under, when it differs from the Principal's own (a sub-agent's is narrowed by its parent's). */
  readonly grant?: readonly ToolRule[];
  /** True when the call's arguments did not parse: the Gate denies it and audits it like any other denial. */
  readonly invalidArgs?: boolean;
}

/** One Gate: checks data where it crosses a trust boundary. */
export interface IGuard {
  check(input: GuardInput): Promise<GuardVerdict>;
}
