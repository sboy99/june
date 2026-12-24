/** Plain data for the thread log's table cases. */
import type { Row, ThreadLogInput } from "../log.ts";

export type Stored = ThreadLogInput["messages"][number];
export type TurnState = ThreadLogInput["turns"][number];
export type Call = TurnState["calls"][number];

export const at = (minute: number) => `2026-07-27T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** A stored message. A later id is a later minute, unless the case says otherwise. */
export const stored = (
  id: string,
  role: Stored["role"],
  content: string,
  more?: Partial<Stored>,
) => ({
  id,
  traceId: "t1",
  role,
  kind: "chat" as const,
  content,
  createdAt: at(Number(id.slice(1))),
  ...more,
});
export const you = (id: string, content: string, more?: Partial<Stored>) =>
  stored(id, "user", content, more);
export const june = (id: string, content: string, more?: Partial<Stored>) =>
  stored(id, "assistant", content, more);

/** A Turn sent from this page, just sent. */
export const turn = (more?: Partial<TurnState>): TurnState => ({
  id: "c1",
  text: "Now?",
  sentAt: at(30),
  status: "sending",
  reply: "",
  calls: [],
  warnings: [],
  ...more,
});

export const ran = (callId: string, more?: Partial<Call>): Call => ({
  callId: callId as Call["callId"],
  parentCallId: null,
  tool: "route.plan",
  args: {},
  verdict: "allow",
  ok: true,
  output: "",
  ...more,
});
export const running = (callId: string) => ran(callId, { ok: null, output: null, running: true });

export const failure = { message: "The line dropped.", at: at(31), unsent: false };

/** A row in one line: what it is, what it says, and how an ask on a tool row was answered. */
export function line(row: Row) {
  if (row.type === "tools") {
    const calls = row.steps.map(({ call }) =>
      call.answer ? `${call.callId}=${call.answer}` : call.callId,
    );
    return `tools ${calls.join(" ")}`;
  }
  if (row.type === "ask") return `ask ${row.step.call.callId}`;
  const { kind, role, content, thinking } = row.message;
  const who = kind === "chat" ? (role === "user" ? "you" : "june") : kind;
  return `${who}: ${thinking ? "(thinking)" : content}`;
}
