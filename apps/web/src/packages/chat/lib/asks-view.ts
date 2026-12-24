/** The log with what is known of its asks: June's list of them, and the answers given here. */
import type { Approval } from "@june/contracts/approvals";
import type { ApprovalId } from "@june/contracts/ids";
import { type Decision, type ShownCall, wordsOf } from "./live-calls.ts";
import type { ShownMessage } from "./rows.ts";

const ANSWER_LOST = "June didn't get your answer. Answer again.";

/** An answer given from a page: on its way or taken, or lost on the way. */
export type GivenAnswer = {
  readonly answer?: Decision;
  /** When it failed to reach June. */
  readonly lostAt?: string;
};

export type GivenAnswers = Readonly<Record<ApprovalId, GivenAnswer>>;

const decisions = { pending: undefined, approved: "approve", denied: "deny" } as const;

/** June's word on an ask beats what was answered here, as when another answer got there first. */
function withAnswer(
  call: ShownCall,
  approval: Approval | undefined,
  given: GivenAnswers,
): ShownCall {
  const approvalId = call.approvalId ?? approval?.id;
  if (call.verdict !== "ask" || !approvalId) return call;
  // A stored call has no words of its own.
  const worded = approval ? { ...call, ...wordsOf(approval) } : call;
  const answer = (approval && decisions[approval.status]) ?? given[approvalId]?.answer;
  if (answer) return { ...worded, approvalId, answer };
  // A call with an outcome is past asking, however old the list is.
  if (approval?.status !== "pending" || call.ok !== null) return worded;
  return { ...worded, approvalId, answer: undefined, running: true };
}

/** An ask of a Turn the log does not hold yet, as another tab's is while it waits. */
function asMessage(approval: Approval, given: GivenAnswers): ShownMessage {
  const { id, callId, tool, args, status, createdAt } = approval;
  const unasked: ShownCall = {
    callId,
    parentCallId: null,
    tool,
    args,
    verdict: "ask",
    ok: null,
    output: null,
    running: status === "pending",
  };
  return {
    id: `approval-${id}`,
    traceId: id,
    role: "assistant",
    kind: "chat",
    content: "",
    createdAt,
    toolCalls: [withAnswer(unasked, approval, given)],
  };
}

function lostRows(approvals: readonly Approval[], given: GivenAnswers): readonly ShownMessage[] {
  const decided = new Set<string>(
    approvals.filter(({ status }) => status !== "pending").map(({ id }) => id),
  );
  return Object.entries(given).flatMap(([id, { lostAt }]) => {
    if (!lostAt || decided.has(id)) return [];
    return {
      id: `${id}-answer-lost`,
      traceId: id,
      role: "assistant",
      kind: "error",
      content: ANSWER_LOST,
      createdAt: lostAt,
    };
  });
}

/**
 * `messages` with each ask open or answered as it stands, and after them the asks they do not hold:
 * the open ones, and those answered since the newest of them.
 */
export function withAsks(
  messages: readonly ShownMessage[],
  approvals: readonly Approval[] = [],
  given: GivenAnswers = {},
): readonly ShownMessage[] {
  // Nearly every log: handed back as it came, so that a long one is not walked and rebuilt.
  if (approvals.length === 0 && Object.keys(given).length === 0) return messages;
  const byCall = new Map(approvals.map((approval) => [approval.callId as string, approval]));
  const held = new Set(messages.flatMap(({ toolCalls = [] }) => toolCalls.map((c) => c.callId)));
  const merged = messages.map((message) => {
    if (!message.toolCalls?.some(({ verdict }) => verdict === "ask")) return message;
    const toolCalls = message.toolCalls.map((call) =>
      withAnswer(call, byCall.get(call.callId), given),
    );
    return { ...message, toolCalls };
  });
  const newest =
    messages
      .map(({ createdAt }) => createdAt)
      .toSorted()
      .at(-1) ?? "";
  const unheld = approvals.filter(
    ({ callId, status, createdAt }) =>
      !held.has(callId) && (status === "pending" || createdAt >= newest),
  );
  return [
    ...merged,
    ...unheld.map((approval) => asMessage(approval, given)),
    ...lostRows(approvals, given),
  ];
}
