import { expect, test } from "bun:test";

import { fakeClock, SPAN_ATTRIBUTE } from "@june/core";
import type {
  AdmittedInput,
  Envelope,
  ITracer,
  ITraceSpan,
  ITurnRunner,
  JobRecord,
  LoopEvent,
  Message,
  Policy,
  Redaction,
  Run,
  RunAlert,
  Schedule,
  StopReason,
  TurnInput,
} from "@june/core";

import { RunJobHandler, type RunSessions } from ".";

const USER = "u";
const FIRE = "2026-03-01T10:00:00.000Z";
const NOW = Date.parse(FIRE) + 1000;
const envelope: Envelope = { userId: USER, sessionId: "job", traceId: "t", principal: "scheduler" };
const schedule: Schedule = {
  id: "sch",
  userId: USER,
  name: "Wind",
  cron: "0 10 * * *",
  timezone: "UTC",
  prompt: "go",
  originSessionId: "origin",
  status: "active",
  nextRunAt: FIRE,
  createdAt: FIRE,
};
const job = (attempts: number): JobRecord => ({
  id: "j",
  kind: "schedule.run",
  payload: JSON.stringify({ userId: USER, scheduleId: "sch", fireTime: FIRE }),
  status: "running",
  attempts,
  maxAttempts: 3,
  runAt: 0,
  leaseUntil: null,
  lastError: null,
});
const span = { setAttribute: () => {} } as unknown as ITraceSpan;
const policy = { principal: "scheduler" } as unknown as Policy;

const deniedCall = (id: string): LoopEvent => ({
  type: "tool_call",
  call: { callId: id, toolName: "shell", args: {} },
  verdict: "deny",
  recordId: `r${id}`,
});
const done: LoopEvent = {
  type: "done",
  stopReason: "end",
  steps: 1,
  model: "m",
  usage: { inputTokens: 1, outputTokens: 1 },
  costUsd: 0,
};

interface Options {
  readonly events: readonly LoopEvent[];
  readonly failLoopAfter?: boolean;
  readonly failFinishOnce?: boolean;
  readonly failAlertOnce?: boolean;
  readonly existingRun?: Run;
  readonly denyInput?: boolean;
  readonly redactions?: readonly Redaction[];
}

function build({
  events,
  failLoopAfter = false,
  failFinishOnce = false,
  failAlertOnce = false,
  existingRun,
  denyInput = false,
  redactions = [],
}: Options) {
  const messages: Message[] = [];
  const alerts: RunAlert[] = [];
  const runs: Run[] = existingRun ? [existingRun] : [];
  let finishFailures = failFinishOnce ? 1 : 0;
  let alertFailures = failAlertOnce ? 1 : 0;
  let nextId = 0;
  const sessions: RunSessions = {
    create: async (userId, channel) => ({ id: "run-session", userId, channel, createdAt: FIRE }),
    appendAssistant: async (userId, sessionId, m) => append(userId, sessionId, "assistant", m),
    history: async (_userId, sessionId) => messages.filter((m) => m.sessionId === sessionId),
  };
  async function append(
    userId: string,
    sessionId: string,
    role: Message["role"],
    m: { content: string; kind?: Message["kind"]; redactions: readonly Redaction[] },
  ): Promise<Message> {
    const message = {
      id: `m${nextId++}`,
      sessionId,
      userId,
      role,
      kind: m.kind ?? "chat",
      content: m.content,
      redactions: m.redactions,
      partial: false,
      traceId: "t",
      createdAt: new Date(NOW).toISOString(),
    } as Message;
    messages.push(message);
    return message;
  }
  const executed: TurnInput[] = [];
  const turns: ITurnRunner = {
    admit: async (content) =>
      denyInput
        ? { action: "deny", message: "too big" }
        : {
            action: "allow",
            input: { text: `admitted ${content}`, redactions: [] } as unknown as AdmittedInput,
          },
    execute: (turn) => {
      executed.push(turn);
      let content = "";
      let stopReason: StopReason = "end";
      let deniedCountsByTool: ReadonlyMap<string, number> = new Map();
      async function* run() {
        yield { type: "turn_started" as const, turnId: "turn", tools: [] };
        for (const event of events) {
          if (event.type === "delta") content += event.text;
          if (event.type === "done") stopReason = event.stopReason;
          if (event.type === "tool_call" && event.verdict === "deny") {
            const { toolName } = event.call;
            const count = deniedCountsByTool.get(toolName) ?? 0;
            deniedCountsByTool = new Map(deniedCountsByTool).set(toolName, count + 1);
          }
          yield event;
        }
        if (failLoopAfter) throw new Error("model down");
      }
      return {
        events: run(),
        report: () => ({
          userMessage: undefined,
          content,
          redactions,
          stopReason,
          nextHistoryBudget: 0,
          completed: true,
          deniedCountsByTool,
        }),
      };
    },
  };
  const handler = new RunJobHandler({
    schedules: { findById: async () => schedule } as never,
    runs: {
      findById: async (_u: string, id: string) => runs.find((r) => r.id === id) ?? null,
      insert: async (r: Run) => void runs.push(r),
      finish: async (_u: string, id: string, outcome: Partial<Run>) => {
        if (finishFailures > 0) {
          finishFailures -= 1;
          throw new Error("db busy");
        }
        const index = runs.findIndex((r) => r.id === id);
        runs[index] = { ...runs[index]!, ...outcome } as Run;
        return true;
      },
    } as never,
    sessions,
    audit: { append: async () => {} } as never,
    alerter: {
      alert: async (a: RunAlert) => {
        if (alertFailures > 0) {
          alertFailures -= 1;
          throw new Error("alert down");
        }
        alerts.push(a);
      },
    },
    tracer: {} as ITracer,
    turns,
    policy,
    clock: fakeClock(NOW),
  });
  return { handler, messages, alerts, runs, executed };
}

test("a retry after a failed finish does not deliver the result twice", async () => {
  const { handler, messages, alerts } = build({
    events: [{ type: "delta", text: "result" }, done],
    failFinishOnce: true,
  });

  await expect(handler.handle(job(1), envelope, span)).rejects.toThrow("db busy");
  await handler.handle(job(2), envelope, span);

  const delivered = messages.filter((m) => m.kind === "scheduled_result");
  expect(delivered).toHaveLength(1);
  expect(
    messages.filter((m) => m.sessionId === "run-session" && m.role === "assistant"),
  ).toHaveLength(1);
  expect(alerts).toHaveLength(0);
});

test("the final-attempt failure alert names the denied Tool calls seen on that attempt", async () => {
  const { handler, alerts, runs } = build({
    events: [deniedCall("1"), deniedCall("2")],
    failLoopAfter: true,
  });

  await expect(handler.handle(job(3), envelope, span)).rejects.toThrow("model down");

  expect(runs[0]?.status).toBe("failed");
  expect(alerts).toHaveLength(1);
  expect(alerts[0]?.summary).toContain("shell x2");
});

test("an alert that fails once is not lost: the Run stays open and the retry raises it", async () => {
  const { handler, runs, alerts } = build({
    events: [deniedCall("1"), { type: "delta", text: "ok" }, done],
    failAlertOnce: true,
  });

  await expect(handler.handle(job(1), envelope, span)).rejects.toThrow("alert down");
  expect(runs[0]?.status).toBe("running");
  await handler.handle(job(2), envelope, span);

  expect(runs[0]?.status).toBe("denied");
  expect(alerts).toHaveLength(1);
});

test("a failed finish on the last attempt, after the alert, posts no second alert", async () => {
  const { handler, runs, alerts } = build({
    events: [deniedCall("1"), { type: "delta", text: "ok" }, done],
    failFinishOnce: true,
  });

  await expect(handler.handle(job(3), envelope, span)).rejects.toThrow("db busy");

  expect(alerts.map((alert) => alert.severity)).toEqual(["warn"]);
  expect(runs[0]?.status).toBe("denied");
});

test("the admitted Schedule prompt runs as a Turn with no history under the scheduler Policy", async () => {
  const { handler, executed } = build({ events: [{ type: "delta", text: "ok" }, done] });

  await handler.handle(job(1), envelope, span);

  expect(executed).toEqual([
    expect.objectContaining({
      envelope: { userId: USER, sessionId: "run-session", traceId: "t", principal: "scheduler" },
      input: { text: "admitted go", redactions: [] },
      history: [],
      policy,
      parent: span,
    }),
  ]);
});

test("a prompt Gate 1 denies is not executed and fails the Run with one alert", async () => {
  const verdicts: unknown[] = [];
  const parent = {
    setAttribute: (name: string, value: unknown) => void verdicts.push([name, value]),
  } as unknown as ITraceSpan;
  const { handler, executed, runs, alerts } = build({ events: [done], denyInput: true });

  await handler.handle(job(1), envelope, parent);

  expect(executed).toEqual([]);
  expect(verdicts).toContainEqual([SPAN_ATTRIBUTE.gate1Verdict, "deny"]);
  expect(runs[0]).toMatchObject({ status: "failed", error: "run stopped: no_result" });
  expect(alerts).toHaveLength(1);
});

test("the delivered result carries what the Turn redacted from the reply", async () => {
  const redactions = [{ kind: "openai_key", count: 1 }] as const;
  const { handler, messages } = build({
    events: [{ type: "delta", text: "ok" }, done],
    redactions,
  });

  await handler.handle(job(1), envelope, span);

  expect(messages.find((m) => m.kind === "scheduled_result")?.redactions).toEqual(redactions);
});
