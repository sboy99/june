import type { ApprovalId, SessionId } from "@june/contracts/ids";
import type { QueryClient } from "@tanstack/react-query";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { queryKeys } from "../../api/react.ts";
import type { AskChannel } from "./ask-channel.ts";
import type { GivenAnswer, GivenAnswers } from "./asks-view.ts";
import type { Decision } from "./live-calls.ts";

/** What another answer having got there first is refused with. */
const CONFLICT = 409;

/** Keeps what this page knows of an answer; undefined forgets it. */
export function holdAnswer(
  queryClient: QueryClient,
  threadId: SessionId,
  approvalId: ApprovalId,
  given: GivenAnswer | undefined,
) {
  queryClient.setQueryData<GivenAnswers>(queryKeys.approvals.answers(threadId), (all = {}) => {
    const { [approvalId]: _, ...others } = all;
    return given ? { ...others, [approvalId]: given } : others;
  });
}

type Answer = {
  readonly client: JuneClient;
  readonly queryClient: QueryClient;
  readonly channel: AskChannel | undefined;
  readonly threadId: SessionId;
  readonly approvalId: ApprovalId;
  readonly decision: Decision;
};

const readAsks = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: queryKeys.approvals.all });

/** Answers an ask: the row shows the answer at once, and opens again if June does not get it. */
export async function answerAsk(answer: Answer) {
  const { client, queryClient, channel, threadId, approvalId, decision } = answer;
  const hold = (given: GivenAnswer | undefined) =>
    holdAnswer(queryClient, threadId, approvalId, given);
  hold({ answer: decision });
  try {
    await client.approvals.decide(approvalId, { decision, sessionId: threadId });
  } catch (error) {
    if (error instanceof JuneError && error.status === CONFLICT) {
      // Answered elsewhere: show what June took.
      await readAsks(queryClient);
      hold(undefined);
      return;
    }
    // Said on an ERROR row.
    hold({ lostAt: new Date().toISOString() });
    return;
  }
  channel?.postMessage({ approvalId, decision, sessionId: threadId });
  void readAsks(queryClient);
  // An approved call may have forgotten something.
  void queryClient.invalidateQueries({ queryKey: queryKeys.memory.all });
}
