// Hard Eval (S1b exit 3): SIGTERM mid-turn finishes or pauses the turn, releases leases and leaves june.db with a clean WAL checkpoint.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { registerApiShutdown } from "@app/api/shared/shutdown.ts";
import { registerWorkerShutdown } from "@app/worker/shutdown.ts";
import { fakeClock, fakeIds } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeModelGateway } from "@june/gateway";
import { JobQueue, JobRunner } from "@june/jobs";
import { InFlight, Lifecycle, type SignalSource } from "@june/lifecycle";
import { JuneDb, SqliteAuditLog, SqliteJobStore } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

const USAGE = { inputTokens: 1, outputTokens: 1 };
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

class FakeSignals implements SignalSource {
  private readonly handlers = new Map<string, () => void>();
  public once(signal: string, handler: () => void): void {
    this.handlers.set(signal, handler);
  }
  public emit(signal: string): void {
    this.handlers.get(signal)?.();
  }
}

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "june-lifecycle-"));
  dirs.push(dir);
  return join(dir, "june.db");
}

/** A clean checkpoint leaves no WAL content behind. */
const walBytes = (dbPath: string): number =>
  existsSync(`${dbPath}-wal`) ? statSync(`${dbPath}-wal`).size : 0;

/** The db as the shutdown hooks see it, recording the order of `checkpoint` and `close` (closing a db also removes its WAL, so file size alone proves little). */
function recordedDb(db: JuneDb, calls: string[]) {
  return {
    checkpoint: () => {
      calls.push("checkpoint");
      db.checkpoint();
    },
    close: () => {
      calls.push("close");
      db.close();
    },
  };
}

function newLifecycle(signals: FakeSignals) {
  const exits: number[] = [];
  const lifecycle = new Lifecycle({ exit: (code) => exits.push(code), hookTimeoutMs: 10_000 });
  lifecycle.listen(signals);
  return { lifecycle, exits };
}

async function startTurn(options: { turnMs: number; graceMs: number }) {
  const dbPath = tempDbPath();
  const db = JuneDb.open(dbPath);
  const inFlight = new InFlight();
  const { app, sessions } = await createEvalApp({
    db,
    userId: "u1",
    inFlight,
    gateway: new FakeModelGateway([
      { type: "delta", text: "partial " },
      { delayMs: options.turnMs },
      { type: "delta", text: "answer" },
      { type: "usage", usage: USAGE, model: "fake" },
    ]),
  });
  const session = await sessions.create("u1", "api");
  const signals = new FakeSignals();
  const { lifecycle, exits } = newLifecycle(signals);
  const order: string[] = [];
  registerApiShutdown(lifecycle, {
    server: { stop: () => order.push("stop-accepting") },
    eventStreams: { abort: () => order.push("end-event-streams") },
    inFlight,
    sandboxes: { disposeAll: async () => void order.push("dispose-sandboxes") },
    db: recordedDb(db, order),
    turnGraceMs: options.graceMs,
  });
  const response = await app.request(`/sessions/${session.id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "hello" }),
  });
  const body = response.text();
  await Bun.sleep(30); // the Turn is now mid-flight
  return { dbPath, db, sessions, session, signals, lifecycle, exits, order, body };
}

test("SIGTERM mid-turn lets the turn finish, stops accepting first, and leaves a clean WAL", async () => {
  const run = await startTurn({ turnMs: 150, graceMs: 5_000 });

  run.signals.emit("SIGTERM");
  const body = await run.body;
  await run.lifecycle.shutdown("wait");

  expect(body).toContain("event: done");
  expect(body).toContain("partial answer");
  expect(run.order).toEqual([
    "stop-accepting",
    "end-event-streams",
    "dispose-sandboxes",
    "checkpoint",
    "close",
  ]);
  expect(run.exits).toEqual([0]);
  expect(walBytes(run.dbPath)).toBe(0);
  const reopened = JuneDb.open(run.dbPath);
  try {
    expect(reopened.pragma("integrity_check")).toBe("ok");
    expect(
      reopened
        .rows("messages")
        .some((row) => row.role === "assistant" && String(row.content).includes("partial answer")),
    ).toBe(true);
  } finally {
    reopened.close();
  }
});

test("a turn that outlives the grace period is paused (aborted), the stream ends, and the WAL is still clean", async () => {
  const run = await startTurn({ turnMs: 600, graceMs: 50 });

  run.signals.emit("SIGINT");
  const body = await run.body;
  await run.lifecycle.shutdown("wait");

  expect(body).toContain('"stopReason":"cancelled"');
  expect(run.order).toEqual([
    "stop-accepting",
    "end-event-streams",
    "dispose-sandboxes",
    "checkpoint",
    "close",
  ]);
  expect(run.exits).toEqual([0]);
  expect(walBytes(run.dbPath)).toBe(0);
  const reopened = JuneDb.open(run.dbPath);
  try {
    expect(reopened.pragma("integrity_check")).toBe("ok");
    expect(reopened.rows("messages").some((row) => row.role === "user")).toBe(true);
  } finally {
    reopened.close();
  }
});

test("a worker SIGTERM mid-job finishes the job, releases a claimed-but-unfinished lease and checkpoints the WAL", async () => {
  const dbPath = tempDbPath();
  const db = JuneDb.open(dbPath);
  const clock = fakeClock(1_000_000);
  const store = new SqliteJobStore(db);
  const queue = new JobQueue(store, { leaseMs: 60_000, clock, ids: fakeIds() });
  const signals = new FakeSignals();
  const { lifecycle, exits } = newLifecycle(signals);
  const dbCalls: string[] = [];
  let jobStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => (jobStarted = resolve));
  const runner = new JobRunner({
    queue,
    bus: new InProcessEventBus(),
    audit: new SqliteAuditLog(db),
    clock,
    ids: fakeIds(),
    handlers: {
      slow: async () => {
        jobStarted();
        await Bun.sleep(100);
      },
    },
  });
  const running = await queue.enqueue("slow", { id: "running-job" });
  const orphan = await queue.enqueue("slow", { id: "orphan-job", runAt: clock.ms + 1 });
  const polling = (async () => {
    await runner.runOnce();
    while (!lifecycle.stopping) await Bun.sleep(5);
  })();
  registerWorkerShutdown(lifecycle, {
    polling: () => polling,
    queue,
    releaseLocks: async () => {},
    sandboxes: { disposeAll: async () => {} },
    db: recordedDb(db, dbCalls),
  });
  await started;
  // A job claimed by this worker but never finished (e.g. a second claim cut short).
  clock.advance(10);
  expect((await queue.claim())?.id).toBe(orphan.id);

  signals.emit("SIGTERM");
  await lifecycle.shutdown("wait");

  expect(exits).toEqual([0]);
  expect(dbCalls).toEqual(["checkpoint", "close"]);
  expect(walBytes(dbPath)).toBe(0);
  const reopened = JuneDb.open(dbPath);
  try {
    const jobs = new SqliteJobStore(reopened);
    expect((await jobs.get(running.id))?.status).toBe("done");
    const released = await jobs.get(orphan.id);
    expect(released?.status).toBe("pending");
    expect(released?.leaseUntil).toBeNull();
  } finally {
    reopened.close();
  }
});

test("signals are handled only by Lifecycle: the api, worker and seed roots and the code they wire name no signal", async () => {
  const glob = new Bun.Glob("{apps/api,apps/worker,apps/seed,src}/**/*.ts");
  const offenders: string[] = [];
  for await (const path of glob.scan(".")) {
    if (path.endsWith(".test.ts") || path.startsWith("src/lifecycle/")) continue;
    if (/\bSIG(INT|TERM)\b|process\.(once|on)\(/.test(await Bun.file(path).text()))
      offenders.push(path);
  }

  expect(offenders).toEqual([]);
});
