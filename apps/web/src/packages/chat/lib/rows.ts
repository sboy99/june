import type { Message } from "@june/contracts/threads";
import { isOpenAsk } from "./asks.ts";
import type { ShownCall } from "./live-calls.ts";

/** A call and the traced Turn it ran in. */
export type Step = { readonly traceId: string; readonly call: ShownCall };

/** A message as a row shows it: a stored one, or one of a Turn still under way. */
export type ShownMessage = Pick<
  Message,
  "kind" | "role" | "content" | "createdAt" | "diff" | "chord"
> & {
  readonly toolCalls?: readonly ShownCall[] | undefined;
  readonly id: string;
  readonly traceId: string;
  /** Names its row, when that is not by its id. */
  readonly rowKey?: string;
  /** On a stored reply: it was cut short. */
  readonly partial?: boolean;
  /** June is still writing it. */
  readonly streaming?: boolean;
  /** June is at work on it and has nothing to show yet. */
  readonly thinking?: boolean;
  /** On an error: the Turn that Retry sends again. */
  readonly retryTurn?: string;
};

export type Row =
  | { readonly type: "tools"; readonly key: string; readonly steps: readonly Step[] }
  | { readonly type: "ask"; readonly key: string; readonly step: Step }
  | { readonly type: "message"; readonly key: string; readonly message: ShownMessage };

/**
 * The rows of a thread, oldest first. Calls that end up side by side are one group.
 */
export function toRows(messages: readonly ShownMessage[]): readonly Row[] {
  // Built in place: copying the list for every row costs too much on a long thread.
  const rows: Row[] = [];
  for (const row of messages.flatMap(partsOf)) {
    const last = rows.at(-1);
    if (row.type !== "tools" || last?.type !== "tools") rows.push(row);
    // Named for its newest message: an older page can add calls above, never below.
    else rows[rows.length - 1] = { ...row, steps: last.steps.concat(row.steps) };
  }
  return rows;
}

/**
 * The calls a message ran stand above a reply, or under a user message. What June asked about stands
 * under either, so that the row stays put as it is answered.
 */
function partsOf(message: ShownMessage): readonly Row[] {
  const { rowKey = message.id, traceId, toolCalls = [] } = message;
  const row: Row = { type: "message", key: rowKey, message };
  const said = isSilent(message) ? [] : [row];
  const steps = toolCalls.map((call) => ({ traceId, call }));
  const ran = toolsRow(
    `tools-${rowKey}`,
    steps.filter(({ call }) => call.verdict !== "ask"),
  );
  const asked = steps.filter(({ call }) => call.verdict === "ask").flatMap(askParts(rowKey));
  return message.role === "user" ? [...said, ...ran, ...asked] : [...ran, ...said, ...asked];
}

const toolsRow = (key: string, steps: readonly Step[]): readonly Row[] =>
  steps.length > 0 ? [{ type: "tools", key, steps }] : [];

/** An open ask has a row of its own; an answered one is a tool row. */
const askParts =
  (rowKey: string) =>
  (step: Step): readonly Row[] => {
    const { callId } = step.call;
    return isOpenAsk(step.call)
      ? [{ type: "ask", key: `ask-${callId}`, step }]
      : toolsRow(`asked-${rowKey}-${callId}`, [step]);
  };

/** A reply with nothing to read, as one stopped before its first word is: it gets no row. */
const isSilent = ({ role, kind, content, diff, thinking }: ShownMessage) =>
  role === "assistant" && kind === "chat" && !content && !diff?.length && !thinking;
