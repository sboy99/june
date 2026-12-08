import type { Principal } from "./envelope.ts";

/** True for a Principal with no person present to answer an Approval: the scheduler and sub-agents. */
export function isUnattended(principal: Principal): boolean {
  // Principal is exactly user | scheduler | subagent, so "not user" is "scheduler or subagent". A new
  // Principal must be classified here on purpose; the exhaustive switch makes the compiler insist.
  switch (principal) {
    case "user":
      return false;
    case "scheduler":
    case "subagent":
      return true;
  }
}
