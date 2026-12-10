import type { Memory, ReflectionPayload } from "@june/core";

import { finishedTurns } from "../reflection-trigger.ts";
import type { FinishedTurn } from "../reflection-trigger.ts";
import type { ReflectionWindow, ReflectorDeps } from "./types.ts";

const MESSAGES_PER_TURN = 4;
const EPOCH = "1970-01-01T00:00:00.000Z";

/** Gathers what one Reflection reads: the Window's Turns, its Feedback and the live input Memories. */
export class ReflectionInputs {
  constructor(private readonly deps: Pick<ReflectorDeps, "messages" | "feedback" | "memory">) {}

  public async gather(payload: ReflectionPayload): Promise<ReflectionWindow> {
    const { userId } = payload;
    const turns = await this.loadWindow(payload);
    const feedback = (await this.deps.feedback.listSince(userId, payload.since ?? EPOCH)).filter(
      (f) => payload.turnIds.includes(f.turnId),
    );
    const inputs = await this.loadMemories(userId, payload.inputMemoryIds);
    const userModel = inputs.find((m) => m.provenance.reflectionTag === "user_model") ?? null;
    const memories = inputs.filter((m) => m !== userModel);
    return { turns, feedback, memories, userModel };
  }

  private async loadWindow(payload: ReflectionPayload): Promise<readonly FinishedTurn[]> {
    const raw = await this.deps.messages.listChatSince(
      payload.userId,
      payload.since,
      payload.turnIds.length * MESSAGES_PER_TURN,
    );
    const byId = new Map(finishedTurns(raw).map((t) => [t.user.id, t] as const));
    return payload.turnIds.flatMap((id) => byId.get(id) ?? []);
  }

  private async loadMemories(userId: string, ids: readonly string[]): Promise<readonly Memory[]> {
    const found = await Promise.all(ids.map((id) => this.deps.memory.findById(userId, id)));
    return found.filter((m): m is Memory => m !== null && m.supersededBy === null);
  }
}
