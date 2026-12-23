import { type Message, messageSchema, type ToolCall, threadSchema } from "@june/contracts/threads";
import { JuneError } from "../errors.ts";
import type { ThreadRecord } from "./store.ts";

export interface SeedMessage {
  readonly role: Message["role"];
  readonly content: string;
  /** ISO 8601; the fake's current time when absent. */
  readonly createdAt?: string;
  readonly toolCalls?: readonly {
    readonly tool: string;
    readonly args?: Readonly<Record<string, unknown>>;
    readonly ok?: boolean;
    readonly output?: string;
  }[];
}

export interface SeedThread {
  readonly id: string;
  readonly title: string;
  /** Oldest first. */
  readonly messages?: readonly SeedMessage[];
}

export interface FakeSeed {
  /** Replaces the sample threads. */
  readonly threads?: readonly SeedThread[];
  /** The number the fake's made-up values are drawn from. */
  readonly random?: number;
}

/** Stored threads from seed data, with every field checked against `contracts`. */
export function seedThreads(threads: readonly SeedThread[], now: number): readonly ThreadRecord[] {
  return threads.map((thread) => toRecord(thread, now));
}

function toRecord(thread: SeedThread, now: number): ThreadRecord {
  const at = new Date(now).toISOString();
  const messages = (thread.messages ?? []).map((message, index) => {
    const id = `${thread.id}-m${index + 1}`;
    const toolCalls = message.toolCalls?.map((call, n): unknown => ({
      callId: `${id}-c${n + 1}`,
      parentCallId: null,
      tool: call.tool,
      verdict: "allow",
      args: call.args ?? {},
      ok: call.ok ?? true,
      output: call.output ?? null,
    })) as ToolCall[] | undefined;
    return check(messageSchema, {
      id,
      sessionId: thread.id,
      role: message.role,
      kind: "chat",
      content: message.content,
      partial: false,
      traceId: `${id}-trace`,
      createdAt: message.createdAt ?? at,
      toolCalls: toolCalls ?? [],
    });
  });
  const summary = check(threadSchema, {
    id: thread.id,
    title: thread.title,
    lastActivityAt: messages.at(-1)?.createdAt ?? at,
  });
  return { ...summary, messages };
}

function check<Output>(
  schema: { safeParse(value: unknown): { success: true; data: Output } | { success: false } },
  value: unknown,
): Output {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new JuneError("validation", "invalid seed");
  return parsed.data;
}
