/**
 * How a Turn's Tool calls are stored, applied by June and by the web app's fake. Pure and without
 * imports. `src/core` cannot import it, so June passes `recordedOutcome` to core's recorder.
 */

export const TOOL_VERDICTS = ["allow", "ask", "deny"] as const;
export type ToolVerdict = (typeof TOOL_VERDICTS)[number];

/** A stored call's `ok` and `output`: both null until it has run, or when it never ran. */
export type ToolOutcome =
  { readonly ok: boolean; readonly output: string } | { readonly ok: null; readonly output: null };

export const UNRUN_OUTCOME = { ok: null, output: null } as const satisfies ToolOutcome;

/** The result of an asked call that was not approved: it never ran. */
export const DENIED_BY_USER_TEXT =
  "The user denied this call, or did not answer in time. It was not run.";

/** The verdict a call is stored with: Gate 2's decision, never how the call went. */
export function recordedVerdict(gate2: ToolVerdict | "redact"): ToolVerdict {
  return gate2 === "allow" || gate2 === "ask" ? gate2 : "deny";
}

/** The outcome a call is stored with, from its result. `ran` is false when it never reached the tool. */
export function recordedOutcome({
  ran,
  ok,
  output,
}: {
  readonly ran: boolean;
  readonly ok: boolean;
  readonly output: string;
}): ToolOutcome {
  return ran ? { ok, output } : UNRUN_OUTCOME;
}
