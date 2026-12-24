import type { Approval } from "@june/contracts/approvals";
import type { Memory } from "@june/contracts/memory";
import type { Run, Schedule } from "@june/contracts/schedules";
import {
  type Message,
  messageSchema,
  type ThreadState,
  type ToolCall,
  threadSchema,
  threadStateSchema,
} from "@june/contracts/threads";
import type { traceStepSchema } from "@june/contracts/traces";
import type { z } from "zod";
import { check } from "./check.ts";
import type { ThreadRecord } from "./store.ts";

export interface SeedMessage {
  readonly role: Message["role"];
  /** `chat` when absent. */
  readonly kind?: Message["kind"];
  readonly content: string;
  /** ISO 8601; the fake's current time when absent. */
  readonly createdAt?: string;
  readonly toolCalls?: readonly {
    readonly tool: string;
    readonly args?: Readonly<Record<string, unknown>>;
    /** `allow` when absent. */
    readonly verdict?: ToolCall["verdict"];
    /** True when absent; null for a call that never ran. */
    readonly ok?: boolean | null;
    readonly output?: string;
    readonly durationMs?: number;
  }[];
  readonly diff?: Message["diff"];
  readonly chord?: string;
}

export interface SeedThread {
  readonly id: string;
  readonly title: string;
  readonly live?: boolean;
  readonly failed?: boolean;
  /** Its threat and route legs; none when absent. */
  readonly state?: ThreadState;
  /** Oldest first. */
  readonly messages?: readonly SeedMessage[];
}

export interface SeedMemory {
  readonly id: string;
  /** `key: value` for a memory June can recall or forget by its key. */
  readonly content: string;
  /** `semantic` when absent. */
  readonly kind?: Memory["kind"];
  /** 0 to 1; 0.6 when absent. */
  readonly importance?: number;
  readonly createdAt?: string;
}

export interface SeedSchedule {
  readonly id: string;
  /** Derived from the prompt when absent. */
  readonly name?: string;
  readonly cron: string;
  readonly prompt: string;
  /** UTC when absent. */
  readonly timezone?: string;
  /** `active` when absent. */
  readonly status?: Schedule["status"];
  /** The thread its results are posted in. */
  readonly sessionId?: string;
}

export interface SeedRun {
  readonly id: string;
  readonly scheduleId: string;
  readonly status: Run["status"];
  readonly error?: string;
  /** ISO 8601; the fake's current time when absent. */
  readonly startedAt?: string;
}

export interface SeedApproval {
  readonly id: string;
  readonly sessionId: string;
  readonly tool: string;
  readonly args?: Readonly<Record<string, unknown>>;
  /** `pending` when absent. */
  readonly status?: Approval["status"];
}

export interface SeedTrace {
  readonly id: string;
  readonly sessionId: string;
  readonly prompt: string;
  /** ISO 8601; the fake's current time when absent. */
  readonly startedAt?: string;
  readonly steps: readonly z.input<typeof traceStepSchema>[];
}

export interface FakeSeed {
  /** Replaces the sample threads. */
  readonly threads?: readonly SeedThread[];
  /** Replaces the sample memories. */
  readonly memories?: readonly SeedMemory[];
  /** Replaces the sample schedules. */
  readonly schedules?: readonly SeedSchedule[];
  /** Replaces the sample runs. */
  readonly runs?: readonly SeedRun[];
  /** None when absent. */
  readonly approvals?: readonly SeedApproval[];
  /** Replaces the sample trace. */
  readonly traces?: readonly SeedTrace[];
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
      verdict: call.verdict ?? "allow",
      args: call.args ?? {},
      ok: call.ok === undefined ? true : call.ok,
      output: call.output ?? null,
      durationMs: call.durationMs,
    })) as ToolCall[] | undefined;
    return check(
      messageSchema,
      {
        id,
        sessionId: thread.id,
        role: message.role,
        kind: message.kind ?? "chat",
        content: message.content,
        partial: false,
        traceId: `${id}-trace`,
        createdAt: message.createdAt ?? at,
        toolCalls: toolCalls ?? [],
        diff: message.diff,
        chord: message.chord,
      },
      "invalid seed",
    );
  });
  const summary = check(
    threadSchema,
    {
      id: thread.id,
      title: thread.title,
      lastActivityAt: messages.at(-1)?.createdAt ?? at,
      live: thread.live,
      failed: thread.failed ?? (messages.at(-1)?.kind === "error" || undefined),
    },
    "invalid seed",
  );
  const state = thread.state && check(threadStateSchema, thread.state, "invalid seed");
  return { ...summary, messages, ...(state ? { state } : {}) };
}
