import type { Envelope, Run, Schedule } from "@june/core";

import type { Reply } from "./conclusion-builder.ts";
import type { RunSessions } from "./types.ts";

/** Stores a Run's reply in the Run's Session and the Schedule's origin Session. */
export class ReplyDeliverer {
  constructor(private readonly sessions: RunSessions) {}

  /** Appends the reply to both Sessions, skipping what an earlier attempt stored. */
  public async deliver(
    schedule: Schedule,
    run: Run,
    envelope: Envelope,
    reply: Reply,
  ): Promise<void> {
    // No Extraction Job rides on these messages: a Run's Turn is never learned from.
    const inRun = await this.sessions.history(envelope.userId, envelope.sessionId);
    if (!inRun.some((m) => m.role === "assistant")) {
      await this.sessions.appendAssistant(envelope.userId, envelope.sessionId, reply);
    }
    const inOrigin = await this.sessions.history(schedule.userId, schedule.originSessionId);
    const delivered = inOrigin.some(
      (m) =>
        m.kind === "scheduled_result" &&
        m.content === reply.content &&
        m.createdAt >= run.startedAt,
    );
    if (!delivered) {
      await this.sessions.appendAssistant(schedule.userId, schedule.originSessionId, {
        ...reply,
        kind: "scheduled_result",
      });
    }
  }
}
