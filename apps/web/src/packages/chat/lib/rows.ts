import type { Message, ToolCall } from "@june/contracts/threads";

/** A call and the traced Turn it ran in. */
export type Step = { readonly traceId: string; readonly call: ToolCall };

export type Row =
  | { readonly type: "tools"; readonly key: string; readonly steps: readonly Step[] }
  | { readonly type: "message"; readonly key: string; readonly message: Message };

/**
 * The rows of a thread, oldest first. A Turn's calls stand above its reply, or under its user
 * message while there is no reply; calls that end up side by side are one group.
 */
export function toRows(messages: readonly Message[]): readonly Row[] {
  return messages.flatMap(partsOf).reduce<readonly Row[]>((rows, row) => {
    const last = rows.at(-1);
    if (row.type !== "tools" || last?.type !== "tools") return rows.concat(row);
    // Named for its newest message: an older page can add calls above, never below.
    return rows.slice(0, -1).concat({ ...row, steps: last.steps.concat(row.steps) });
  }, []);
}

function partsOf(message: Message): readonly Row[] {
  const row: Row = { type: "message", key: message.id, message };
  const steps = message.toolCalls?.map((call) => ({ traceId: message.traceId, call })) ?? [];
  if (steps.length === 0) return [row];
  const tools: Row = { type: "tools", key: `tools-${message.id}`, steps };
  return message.role === "user" ? [row, tools] : [tools, row];
}
