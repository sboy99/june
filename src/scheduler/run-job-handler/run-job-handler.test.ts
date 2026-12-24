import { expect, test } from "bun:test";

import { fakeClock, SKILL_TOOLS } from "@june/core";
import type {
  Envelope,
  ILoopRunner,
  ITracer,
  ITraceSpan,
  JobRecord,
  LoopEvent,
  Message,
  Policy,
  Run,
  RunAlert,
  Schedule,
  SkillInjection,
  SkillMatch,
  ToolSelection,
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
  readonly skill?: SkillMatch;
}

function build({
  events,
  failLoopAfter = false,
  failFinishOnce = false,
  failAlertOnce = false,
  existingRun,
  skill,
}: Options) {
  const messages: Message[] = [];
  const alerts: RunAlert[] = [];
  const runs: Run[] = existingRun ? [existingRun] : [];
  let finishFailures = failFinishOnce ? 1 : 0;
  let alertFailures = failAlertOnce ? 1 : 0;
  let nextId = 0;
  const sessions: RunSessions = {
    create: async (userId, channel) => ({ id: "run-session", userId, channel, createdAt: FIRE }),
    appendUser: async (userId, sessionId, m) => append(userId, sessionId, "user", m),
    appendAssistant: async (userId, sessionId, m) => append(userId, sessionId, "assistant", m),
    history: async (_userId, sessionId) => messages.filter((m) => m.sessionId === sessionId),
  };
  async function append(
    userId: string,
    sessionId: string,
    role: Message["role"],
    m: { content: string; kind?: Message["kind"] },
  ): Promise<Message> {
    const message = {
      id: `m${nextId++}`,
      sessionId,
      userId,
      role,
      kind: m.kind ?? "chat",
      content: m.content,
      redactions: [],
      partial: false,
      traceId: "t",
      createdAt: new Date(NOW).toISOString(),
    } as Message;
    messages.push(message);
    return message;
  }
  const loopCalls: { policy: Policy; selection: ToolSelection | undefined }[] = [];
  const injections: SkillInjection[] = [];
  const loop: ILoopRunner = {
    run: async function* (_envelope, _context, policy, _signal, _parent, selection) {
      loopCalls.push({ policy, selection });
      yield* events;
      if (failLoopAfter) throw new Error("model down");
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
    toolCalls: { insert: async () => {}, recordOutcome: async () => true } as never,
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
    loop,
    policy: {
      grant: [
        { tool: "web.search", verdict: "allow" },
        { tool: "fs.write", verdict: "allow" },
      ],
    } as unknown as Policy,
    context: { build: async () => ({ messages: [], ...(skill ? { skill } : {}) }) },
    narrowToCeiling: (grant, ceiling) => grant.filter((rule) => ceiling.includes(rule.tool)),
    skillInjections: {
      record: async (injection: SkillInjection) => void injections.push(injection),
    } as never,
    gates: {
      input: async (content) => ({ action: "allow", text: content, redactions: [] }),
      reply: (stream) => stream,
    },
    clock: fakeClock(NOW),
  });
  return { handler, messages, alerts, runs, loopCalls, injections };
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

test("a Run with a matched Skill runs under the Grant narrowed to its Tool ceiling and records the injection", async () => {
  const skill: SkillMatch = {
    name: "digest",
    version: 3,
    similarity: 0.8,
    toolCeiling: ["web.search"],
  } as SkillMatch;
  const { handler, loopCalls, injections, messages } = build({
    events: [{ type: "delta", text: "ok" }, done],
    skill,
  });

  await handler.handle(job(1), envelope, span);

  expect(loopCalls[0]?.policy.grant.map((r) => r.tool)).toEqual(["web.search"]);
  expect(loopCalls[0]?.selection).toEqual(SKILL_TOOLS);
  const userTurn = messages.find((m) => m.role === "user");
  expect(injections).toEqual([
    expect.objectContaining({
      userId: USER,
      turnId: userTurn?.id,
      skillName: "digest",
      version: 3,
      similarity: 0.8,
    }),
  ]);
});

test("a Run with no matched Skill keeps the whole Grant and records nothing", async () => {
  const { handler, loopCalls, injections } = build({
    events: [{ type: "delta", text: "ok" }, done],
  });

  await handler.handle(job(1), envelope, span);

  expect(loopCalls[0]?.policy.grant).toHaveLength(2);
  expect(loopCalls[0]?.selection).toBeUndefined();
  expect(injections).toHaveLength(0);
});
