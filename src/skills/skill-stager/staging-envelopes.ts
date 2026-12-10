import type { Envelope } from "@june/core";

import type { SkillStagerDeps } from "./types.ts";

/** Mints the Envelope each staging run (a replay or the judge) executes under. */
export class StagingEnvelopes {
  constructor(private readonly deps: Pick<SkillStagerDeps, "ids" | "unattendedPolicy">) {}

  public forUser(userId: string): Envelope {
    return {
      userId,
      sessionId: `stg-${this.deps.ids.next()}`,
      traceId: this.deps.ids.nextTraceId(),
      principal: this.deps.unattendedPolicy.principal,
    };
  }
}
