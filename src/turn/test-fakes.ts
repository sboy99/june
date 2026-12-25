import { fakeClock } from "@june/core";
import type {
  Envelope,
  ITraceSpan,
  LoopEvent,
  Message,
  Policy,
  SkillInjection,
  ToolCallRecord,
  ToolSelection,
  TurnOutput,
} from "@june/core";

import { TurnRunner } from "./turn-runner.ts";
import type { TurnContextResult, TurnRunnerDeps } from "./types.ts";

export const envelope: Envelope = {
  userId: "local",
  sessionId: "s1",
  traceId: "t1",
  principal: "user",
};

export const policy: Policy = {
  principal: "user",
  grant: [
    { tool: "files.read", verdict: "allow" },
    { tool: "shell", verdict: "allow" },
  ],
  budgets: {
    maxSteps: 4,
    maxTokens: 1000,
    maxCostUsd: 1,
    maxWallMs: 1000,
    approvalTimeoutMs: 1000,
  },
};

const span = {} as ITraceSpan;

export const delta = (text: string): LoopEvent => ({ type: "delta", text });

export const toolCall = (callId: string, verdict: "allow" | "deny" = "allow"): LoopEvent => ({
  type: "tool_call",
  call: { callId, toolName: "files.read", args: {} },
  verdict,
  recordId: `row-${callId}`,
});

export const toolResult = (callId: string): LoopEvent => ({
  type: "tool_result",
  callId,
  ran: true,
  result: { ok: true, output: "done" },
  costUsd: 0.5,
});

export const done: LoopEvent = {
  type: "done",
  stopReason: "budget_steps",
  steps: 1,
  model: "m",
  usage: { inputTokens: 1, outputTokens: 1 },
  costUsd: 0,
};

export interface FakeTurnOptions {
  /** What the Loop yields; a function is run in place, to abort or throw mid-stream. */
  readonly script?: readonly (LoopEvent | (() => void))[];
  readonly context?: Partial<TurnContextResult>;
  readonly gates?: Partial<TurnRunnerDeps["gates"]>;
  readonly signal?: AbortSignal;
  /** Thrown instead of storing a Tool call. */
  readonly failInsert?: Error;
}

/** A `TurnRunner` over in-memory adapters that keep what they were given. */
export function fakeTurn(options: FakeTurnOptions = {}) {
  const messages: Message[] = [];
  let calls: readonly ToolCallRecord[] = [];
  const injections: SkillInjection[] = [];
  const loopRuns: { policy: Policy; selection: ToolSelection | undefined }[] = [];
  const runner = new TurnRunner({
    context: {
      build: async (_history, userMessage) => ({
        messages: [{ role: "user", content: userMessage }],
        nextHistoryBudget: 100,
        ...options.context,
      }),
    },
    sessions: {
      appendUser: async (userId, sessionId, message) => {
        const stored = {
          ...message,
          id: `m${messages.length + 1}`,
          userId,
          sessionId,
          role: "user",
          kind: "chat",
          partial: false,
          createdAt: "2026-01-01T00:00:00.000Z",
        } as Message;
        messages.push(stored);
        return stored;
      },
    },
    gates: {
      input: async (content) => ({ action: "allow", text: content, redactions: [] }),
      reply: (stream) => stream,
      ...options.gates,
    },
    loop: {
      async *run(_envelope, _context, runPolicy, _signal, _parent, selection) {
        loopRuns.push({ policy: runPolicy, selection });
        for (const step of options.script ?? []) {
          if (typeof step === "function") step();
          else yield step;
        }
      },
    },
    toolCalls: {
      insert: async (row) => {
        if (options.failInsert) throw options.failInsert;
        calls = [...calls, row];
      },
      recordOutcome: async (_userId, id, outcome) => {
        const found = calls.some((row) => row.id === id);
        calls = calls.map((row) => (row.id === id ? { ...row, ...outcome } : row));
        return found;
      },
      findById: async (_userId, id) => calls.find((row) => row.id === id) ?? null,
      listBySession: async () => calls,
    },
    skillInjections: {
      record: async (injection) => void injections.push(injection),
      listByTurn: async () => injections,
    },
    narrowToCeiling: (grant, ceiling) => grant.filter((rule) => ceiling.includes(rule.tool)),
    clock: fakeClock(),
  });

  /** Admits `content` and executes it, collecting the events and the failure that ended them. */
  const run = async (content = "hi") => {
    const admission = await runner.admit(content, envelope, span);
    if (admission.action === "deny") throw new Error(admission.message);
    const execution = runner.execute({
      envelope,
      input: admission.input,
      history: [],
      policy,
      signal: options.signal ?? new AbortController().signal,
      parent: span,
    });
    const events: TurnOutput[] = [];
    let failure: unknown;
    try {
      for await (const event of execution.events) events.push(event);
    } catch (error) {
      failure = error;
    }
    return { admission, events, failure, report: execution.report() };
  };

  return {
    runner,
    run,
    messages,
    get calls() {
      return calls;
    },
    injections,
    loopRuns,
  };
}
