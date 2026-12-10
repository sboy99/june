import { isoAt } from "@june/core";
import type { IClock, IMessageLog, Message } from "@june/core";

import type { InferredFeedbackRecorder } from "./inferred-feedback-recorder.ts";

/** Most chat messages read per user in one sweep; the lookback keeps it well under this. */
const MAX_MESSAGES_PER_USER = 2_000;

export interface AbandonSweepDeps {
  readonly messages: IMessageLog;
  readonly recorder: InferredFeedbackRecorder;
  readonly config: { readonly abandonMs: number; readonly abandonLookbackMs: number };
  readonly clock: IClock;
}

/**
 * The idle sweep for Abandon (D3). A Session whose last chat message is a finished assistant reply
 * older than the timeout, with no follow-up, records an Abandon on that reply's Turn. Only the last
 * Turn of a Session counts, and the recorder keeps a repeated sweep from recording it twice. Call it
 * on a timer; it never runs on the chat path.
 */
export class AbandonSweep {
  private readonly clock: IClock;

  constructor(private readonly deps: AbandonSweepDeps) {
    this.clock = deps.clock;
  }

  /** Returns how many Abandons it newly recorded. */
  public async sweep(): Promise<number> {
    const users = await this.deps.messages.listUserIds();
    const counts = await Promise.all(users.map((userId) => this.sweepUser(userId)));
    return counts.reduce((sum, n) => sum + n, 0);
  }

  private async sweepUser(userId: string): Promise<number> {
    const now = this.clock.now().getTime();
    const since = isoAt(now - this.deps.config.abandonLookbackMs);
    const chat = (
      await this.deps.messages.listChatSince(userId, since, MAX_MESSAGES_PER_USER)
    ).filter((m) => m.kind === "chat");
    const turnIds = [...bySession(chat).values()].flatMap((session) =>
      this.abandonedTurn(session, now),
    );
    const recorded = await Promise.all(
      turnIds.map((turnId) => this.deps.recorder.record(userId, turnId, "abandon")),
    );
    return recorded.filter(Boolean).length;
  }

  /** The Turn id of a Session's last exchange when its reply was left unanswered long enough. */
  private abandonedTurn(session: readonly Message[], now: number): readonly string[] {
    const reply = session.at(-1);
    const user = session.at(-2);
    if (reply?.role !== "assistant" || reply.partial || user?.role !== "user") return [];
    return now - Date.parse(reply.createdAt) > this.deps.config.abandonMs ? [user.id] : [];
  }
}

function bySession(messages: readonly Message[]): ReadonlyMap<string, readonly Message[]> {
  const sessions = new Map<string, readonly Message[]>();
  for (const message of messages)
    sessions.set(message.sessionId, [...(sessions.get(message.sessionId) ?? []), message]);
  return sessions;
}
