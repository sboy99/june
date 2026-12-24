import type { Approval } from "@june/contracts/approvals";
import type { ApprovalId, SessionId } from "@june/contracts/ids";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { answerAsk, holdAnswer } from "./answer-ask.ts";
import { type AskChannel, takenAnswerSchema } from "./ask-channel.ts";
import type { GivenAnswers } from "./asks-view.ts";
import type { Decision } from "./live-calls.ts";

/** Where a thread's asks are cached. */
export const asksKey = (threadId: SessionId | undefined) =>
  queryKeys.approvals.list(threadId ? { sessionId: threadId } : {});

/** Keeps the answers other tabs say June has taken. */
function useHeardAnswers(channel: AskChannel | undefined) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!channel) return;
    const hear = ({ data }: MessageEvent) => {
      const heard = takenAnswerSchema.safeParse(data);
      if (!heard.success) return;
      const { sessionId, approvalId, decision } = heard.data;
      holdAnswer(queryClient, sessionId, approvalId, { answer: decision });
    };
    channel.addEventListener("message", hear);
    return () => channel.removeEventListener("message", hear);
  }, [channel, queryClient]);
}

/** The thread's asks as June lists them, the answers given to them, and the way to answer one. */
export function useAsks(threadId: SessionId | undefined, channel: AskChannel | undefined) {
  const client = useJuneClient();
  const queryClient = useQueryClient();
  useHeardAnswers(channel);
  const { data: approvals } = useQuery<Approval[]>({
    queryKey: asksKey(threadId),
    queryFn: threadId ? () => client.approvals.list({ sessionId: threadId }) : skipToken,
  });
  const { data: answers } = useQuery<GivenAnswers>({
    queryKey: queryKeys.approvals.answers(threadId),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  });

  return {
    approvals,
    answers,
    answer: (approvalId: ApprovalId, decision: Decision) => {
      if (!threadId) return;
      void answerAsk({ client, queryClient, channel, threadId, approvalId, decision });
    },
  };
}
