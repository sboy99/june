/** How a thread's log is put together, the same for what shows it and what counts in it. */
import type { Approval } from "@june/contracts/approvals";
import type { SessionId } from "@june/contracts/ids";
import { queryKeys } from "../../api/react.ts";
import { type GivenAnswers, withAsks } from "./asks-view.ts";
import type { ShownMessage } from "./rows.ts";
import { type Turn, withTurns } from "./turns.ts";

/** Where a thread's asks are cached. */
export const asksKey = (threadId: SessionId | undefined) =>
  queryKeys.approvals.list(threadId ? { sessionId: threadId } : {});

/** The stored messages with this page's Turns among them, and the asks as they stand. */
export const shownLog = (
  messages: readonly ShownMessage[],
  turns: readonly Turn[],
  approvals: readonly Approval[] | undefined,
  answers: GivenAnswers | undefined,
): readonly ShownMessage[] => withAsks(withTurns(messages, turns), approvals, answers);
