import type { Envelope } from "./envelope.ts";
import type { GateId } from "./events.ts";
import type { Redaction } from "./session.ts";

export type GuardVerdict =
  | { readonly action: "allow" }
  | { readonly action: "redact"; readonly content: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "ask"; readonly reason: string }
  | { readonly action: "deny"; readonly reason: string };

export interface GuardInput {
  readonly gate: GateId;
  readonly envelope: Envelope;
  readonly content: string;
}

/** One Gate: checks data where it crosses a trust boundary. */
export interface IGuard {
  check(input: GuardInput): Promise<GuardVerdict>;
}
