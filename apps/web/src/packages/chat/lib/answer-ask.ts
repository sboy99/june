import type { ApprovalId, SessionId } from "@june/contracts/ids";
import type { JuneClient } from "../../api/client.ts";
import type { Decision, ShownCall } from "./live-calls.ts";
import type { Turn } from "./turns.ts";

type Answer = {
  readonly client: JuneClient;
  readonly threadId: SessionId;
  readonly approvalId: ApprovalId;
  readonly decision: Decision;
  /** Applies a change to the Turn that asked. */
  readonly update: (change: (turn: Turn) => Turn) => void;
};

const withAnswer = (
  calls: readonly ShownCall[],
  approvalId: ApprovalId,
  answer: Decision | undefined,
) => calls.map((call) => (call.approvalId === approvalId ? { ...call, answer } : call));

/** Answers an ask: the row shows the answer at once, and opens again if June does not get it. */
export async function answerAsk({ client, threadId, approvalId, decision, update }: Answer) {
  update(({ answerLostAt: _, ...turn }) => ({
    ...turn,
    calls: withAnswer(turn.calls, approvalId, decision),
  }));
  try {
    await client.approvals.decide(approvalId, { decision, sessionId: threadId });
    return true;
  } catch {
    // Said on the Turn's own ERROR row.
    update((turn) => ({
      ...turn,
      calls: withAnswer(turn.calls, approvalId, undefined),
      answerLostAt: new Date().toISOString(),
    }));
    return false;
  }
}
