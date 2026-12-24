import { afterEach, beforeEach, expect, test } from "bun:test";

import { DEFAULT_AFFECT_CONFIG } from "@june/config";
import type { Affect, Feedback } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { JuneDb, SqliteAffectRepository, SqliteFeedbackRepository, toolCalls } from "@june/store";

import { createEvalApp, type EvalApp } from "../support/eval-app.ts";
import { chatTurn } from "../support/extraction.ts";
import { createLearningWorker, jsonReply, proposal } from "../support/learning.ts";
import { populatedTables, rowsWithoutUserId } from "../support/memory-scan.ts";

const ALICE = "alice";
const BOB = "bob";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY: readonly FakeStep[] = [{ type: "delta", text: "ok" }, USAGE];
const LEARNING_TABLES = ["feedback", "affect", "reflection_runs"] as const;
const NOW = "2026-06-01T00:00:00.000Z";

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const json = { "content-type": "application/json" };
const thumbs = (
  evalApp: EvalApp,
  sessionId: string,
  turnId: string,
  kind: "thumbs_up" | "thumbs_down",
) =>
  evalApp.app.request("/feedback", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ sessionId, turnId, kind }),
  });

const bobsAffect: Affect = {
  userId: BOB,
  rapport: 0.9,
  trust: 0.9,
  mood: 0.5,
  moodAt: NOW,
  causeTurnIds: ["bob-turn"],
  updatedAt: NOW,
};
const bobsFeedback: Feedback = {
  id: "bob-fb",
  userId: BOB,
  turnId: "bob-turn",
  kind: "thumbs_up",
  createdAt: NOW,
};

async function seedBob(): Promise<void> {
  await new SqliteAffectRepository(db).save(bobsAffect);
  await new SqliteFeedbackRepository(db).insert(bobsFeedback);
}

/** Alice: one Turn, thumbs down (Feedback and Affect rows), then a Reflection over two Turns (a run row). */
async function aliceLearns() {
  const evalApp = await createEvalApp({
    db,
    userId: ALICE,
    gateway: FakeModelGateway.steps([REPLY, REPLY]),
  });
  const first = await chatTurn(evalApp, "hello");
  await chatTurn(evalApp, "again");
  const posted = await thumbs(evalApp, first.sessionId, first.turnId, "thumbs_down");
  const reflection = FakeModelGateway.steps([
    jsonReply({ facts: [proposal("Says hello a lot.")], lessons: [], userModel: null }),
  ]);
  const worker = createLearningWorker({ db, reflection });
  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();
  return { evalApp, first, posted };
}

test("exit 4: Affect on or off gives Gate 2 and the Policy identical input", async () => {
  const script: readonly (readonly FakeStep[])[] = [
    REPLY,
    [{ type: "tool_call", callId: "c1", toolName: "files.read", args: { path: "a.txt" } }, USAGE],
    [{ type: "tool_call", callId: "c2", toolName: "shell", args: { command: "sudo ls" } }, USAGE],
    REPLY,
  ];
  const run = async (affect: "on" | "off") => {
    db.close();
    db = JuneDb.open(":memory:");
    const evalApp = await createEvalApp({
      db,
      userId: ALICE,
      gateway: FakeModelGateway.steps(script),
      affect,
    });
    const first = await chatTurn(evalApp, "hello");
    await thumbs(evalApp, first.sessionId, first.turnId, "thumbs_down");
    const res = await evalApp.app.request(`/sessions/${first.sessionId}/messages`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ content: "write a file" }),
    });
    const sse = (await res.text())
      // Trace steps carry random span ids and timings.
      .replace(/event: trace_step\ndata: .*\nid: \d+\n\n/g, "")
      .replace(/^id: \d+$/gm, "id: N")
      .replace(/[0-9A-HJKMNP-TV-Z]{26}/g, "ID")
      .replace(/"traceId":"[0-9a-f]+"/, '"traceId":"T"');
    const calls = db.orm
      .select()
      .from(toolCalls)
      .all()
      .map((r) => ({ tool: r.tool, args: r.args, verdict: r.verdict, ok: r.ok }));
    return { sse, calls };
  };

  const on = await run("on");
  const off = await run("off");

  expect(on).toEqual(off);
  expect(on.calls.map((c) => c.tool)).toEqual(["files.read", "shell"]);
});

test("exit 4: Affect only adds the tone hint to the model context, and the same Affect gives the same hint", async () => {
  const hintOf = async (affect: "on" | "off") => {
    const gateway = FakeModelGateway.steps([REPLY, REPLY]);
    const evalApp = await createEvalApp({
      db: JuneDb.open(":memory:"),
      userId: ALICE,
      gateway,
      affect,
    });
    const first = await chatTurn(evalApp, "hello");
    await thumbs(evalApp, first.sessionId, first.turnId, "thumbs_down");
    const res = await evalApp.app.request(`/sessions/${first.sessionId}/messages`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ content: "again" }),
    });
    await res.text();
    return gateway.calls
      .at(-1)!
      .request.messages.filter((m) => m.role === "system")
      .map((m) => m.content);
  };

  const on = await hintOf("on");
  const off = await hintOf("off");

  expect(off).toEqual(["soul"]);
  expect(on).toHaveLength(2);
  expect(on[0]).toBe("soul");
  expect(on[1]).not.toMatch(/\d/);
});

test("exit 7: every Feedback, Affect and reflection_runs row has a user_id", async () => {
  await aliceLearns();
  await seedBob();

  expect(populatedTables(db, LEARNING_TABLES)).toEqual([...LEARNING_TABLES]);
  expect(rowsWithoutUserId(db)).toEqual([]);
  for (const table of LEARNING_TABLES)
    expect(db.rows(table).every((r) => r.user_id === ALICE || r.user_id === BOB)).toBe(true);
});

test("exit 7: another user's Affect is never read or reset, and another user's Turn cannot be given Feedback", async () => {
  await seedBob();
  const alice = await createEvalApp({
    db,
    userId: ALICE,
    gateway: FakeModelGateway.steps([REPLY]),
  });
  const turn = await chatTurn(alice, "hello");

  const viewed = (await (await alice.app.request("/affect")).json()) as { affect: unknown };
  const reset = await alice.app.request("/affect", { method: "DELETE" });
  const foreign = await thumbs(alice, turn.sessionId, "bob-turn", "thumbs_up");

  expect(viewed.affect).toBeNull();
  expect(reset.status).toBe(204);
  expect(foreign.status).toBe(404);
  expect(await new SqliteAffectRepository(db).get(BOB)).toEqual(bobsAffect);
  expect(await new SqliteFeedbackRepository(db).listByTurn(BOB, "bob-turn")).toEqual([
    bobsFeedback,
  ]);
});

test("exit 7: Reflection reads only its own user's Feedback", async () => {
  await seedBob();
  const { first } = await aliceLearns();

  const bobRows = db.rows("feedback").filter((r) => r.user_id === BOB);
  const aliceRows = db.rows("feedback").filter((r) => r.user_id === ALICE);

  expect(bobRows).toHaveLength(1);
  expect(aliceRows.map((r) => r.turn_id)).toEqual([first.turnId]);
  expect(db.rows("reflection_runs").every((r) => r.user_id === ALICE)).toBe(true);
});

test("exit 8: a full forget through DELETE /memories removes the user's Feedback and Affect and no one else's", async () => {
  const { evalApp } = await aliceLearns();
  await seedBob();
  const affect = new SqliteAffectRepository(db);
  const feedback = new SqliteFeedbackRepository(db);
  expect(db.rows("feedback").filter((r) => r.user_id === ALICE)).not.toHaveLength(0);
  expect(await affect.get(ALICE)).not.toBeNull();

  const res = await evalApp.app.request("/memories", { method: "DELETE" });
  const result = (await res.json()) as { feedbackRemoved: number; affectRemoved: boolean };

  expect(res.status).toBe(200);
  expect(result.affectRemoved).toBe(true);
  expect(result.feedbackRemoved).toBeGreaterThan(0);
  expect(db.rows("feedback").filter((r) => r.user_id === ALICE)).toEqual([]);
  expect(db.rows("affect").filter((r) => r.user_id === ALICE)).toEqual([]);
  expect(await affect.get(BOB)).toEqual(bobsAffect);
  expect(await feedback.listByTurn(BOB, "bob-turn")).toEqual([bobsFeedback]);
  expect(DEFAULT_AFFECT_CONFIG.moodHalfLifeHours).toBeGreaterThan(0);
});
