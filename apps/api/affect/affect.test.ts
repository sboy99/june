import { afterEach, beforeEach, expect, test } from "bun:test";

import { DEFAULT_AFFECT_CONFIG } from "@june/config";
import { fakeClock } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb, toolCalls } from "@june/store";

import { createEvalApp, type EvalApp } from "../../../evals/support/eval-app.ts";

const USER_ID = "me";
const START = Date.parse("2026-01-01T00:00:00.000Z");
const HOUR_MS = 3_600_000;
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY: readonly FakeStep[] = [{ type: "delta", text: "ok" }, USAGE];
/** Turn 1 replies; Turn 2 makes an allowed call, a hard-denied call, then replies. */
const PARITY_SCRIPT: readonly (readonly FakeStep[])[] = [
  REPLY,
  [{ type: "tool_call", callId: "c1", toolName: "files.read", args: { path: "a.txt" } }, USAGE],
  [{ type: "tool_call", callId: "c2", toolName: "shell", args: { command: "sudo ls" } }, USAGE],
  REPLY,
];

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function turn(
  evalApp: EvalApp,
  sessionId: string,
  content: string,
): Promise<{ turnId: string; text: string }> {
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
  const text = await res.text();
  return { turnId: /"turnId":"([^"]+)"/.exec(text)?.[1] ?? "", text };
}

async function start(
  options: Partial<Parameters<typeof createEvalApp>[0]> & {
    script?: readonly (readonly FakeStep[])[];
  } = {},
) {
  const gateway = FakeModelGateway.steps(options.script ?? [REPLY, REPLY]);
  const clock = fakeClock(START);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway, clock, ...options });
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const thumbs = (turnId: string, kind: "thumbs_up" | "thumbs_down") =>
    evalApp.app.request("/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, turnId, kind }),
    });
  return { ...evalApp, gateway, sessionId, thumbs, advance: (ms: number) => clock.advance(ms) };
}

const viewAffect = async (app: EvalApp["app"]) =>
  ((await (await app.request("/affect")).json()) as { affect: Record<string, unknown> | null })
    .affect;

test("GET /affect is null until Feedback arrives, then shows levels and the cause Turn", async () => {
  const t = await start();
  expect(await viewAffect(t.app)).toBeNull();
  const { turnId } = await turn(t, t.sessionId, "hello");

  const res = await t.thumbs(turnId, "thumbs_down");

  expect(res.status).toBe(201);
  const affect = await viewAffect(t.app);
  expect(affect?.causeTurnIds).toEqual([turnId]);
  expect(affect?.mood).toBeCloseTo(DEFAULT_AFFECT_CONFIG.deltas.thumbs_down.mood);
  expect(affect?.trust).toBeCloseTo(0.5 + DEFAULT_AFFECT_CONFIG.deltas.thumbs_down.trust);
});

test("GET /affect shows mood as of now, halved after one half-life", async () => {
  const t = await start();
  const { turnId } = await turn(t, t.sessionId, "hello");
  await t.thumbs(turnId, "thumbs_up");

  t.advance(DEFAULT_AFFECT_CONFIG.moodHalfLifeHours * HOUR_MS);

  expect((await viewAffect(t.app))?.mood).toBeCloseTo(
    DEFAULT_AFFECT_CONFIG.deltas.thumbs_up.mood / 2,
  );
});

test("DELETE /affect resets it and the next Turn has no tone hint", async () => {
  const t = await start({ script: [REPLY, REPLY, REPLY] });
  const first = await turn(t, t.sessionId, "hello");
  await t.thumbs(first.turnId, "thumbs_down");
  await turn(t, t.sessionId, "again");
  const hinted = t.gateway.calls[1]?.request.messages.filter((m) => m.role === "system").length;

  const res = await t.app.request("/affect", { method: "DELETE" });
  await turn(t, t.sessionId, "once more");

  expect(res.status).toBe(204);
  expect(await viewAffect(t.app)).toBeNull();
  const afterReset = t.gateway.calls[2]?.request.messages.filter((m) => m.role === "system").length;
  expect([hinted, afterReset]).toEqual([2, 1]);
});

test("the hint is a number-free system message right after the Soul", async () => {
  const t = await start();
  const first = await turn(t, t.sessionId, "hello");
  await t.thumbs(first.turnId, "thumbs_down");

  await turn(t, t.sessionId, "again");

  const messages = t.gateway.calls[1]?.request.messages ?? [];
  expect(messages[0]?.content).toBe("soul");
  expect(messages[1]?.role).toBe("system");
  expect(messages[1]?.content).not.toMatch(/\d/);
});

test("another user's Affect is never read or reset", async () => {
  const t = await start();
  await t.affectRepository.save({
    userId: "other",
    rapport: 0.9,
    trust: 0.9,
    mood: 0.9,
    moodAt: new Date(START).toISOString(),
    causeTurnIds: [],
    updatedAt: new Date(START).toISOString(),
  });

  const viewed = await viewAffect(t.app);
  await t.app.request("/affect", { method: "DELETE" });

  expect(viewed).toBeNull();
  expect((await t.affectRepository.get("other"))?.trust).toBe(0.9);
});

test("Gate 2 and the Policy get identical input with Affect on or off", async () => {
  const run = async (affect: "on" | "off") => {
    db.close();
    db = JuneDb.open(":memory:");
    const t = await start({ affect, script: PARITY_SCRIPT });
    const first = await turn(t, t.sessionId, "hello");
    await t.thumbs(first.turnId, "thumbs_down");
    const second = await turn(t, t.sessionId, "write a file");
    const rows = db.orm.select().from(toolCalls).all();
    return {
      sse: second.text
        // Trace steps name their spans, whose ids are random.
        .replace(/event: trace_step\ndata: .*\nid: \d+\n\n/g, "")
        .replace(/^id: \d+$/gm, "id: N")
        .replace(/[0-9A-HJKMNP-TV-Z]{26}/g, "ID")
        .replace(/"traceId":"[0-9a-f]+"/, '"traceId":"T"'),
      calls: rows.map((r) => ({ tool: r.tool, args: r.args, verdict: r.verdict, ok: r.ok })),
    };
  };

  const on = await run("on");
  const off = await run("off");

  expect(on).toEqual(off);
});
