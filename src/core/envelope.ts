/** Who or what initiated a request. Decides which Policy applies. */
export type Principal = "user" | "scheduler" | "subagent";

/** Identity and tracing context attached to every request. */
export interface Envelope {
  readonly userId: string;
  readonly sessionId: string;
  readonly traceId: string;
  readonly principal: Principal;
}
