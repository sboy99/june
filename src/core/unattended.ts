import type { Principal } from "./envelope.ts";

/** True for a Principal with no person present to answer an Approval: the scheduler and sub-agents. */
export function isUnattended(principal: Principal): boolean {
  return principal !== "user";
}
