import { afterEach, beforeEach, expect, test } from "bun:test";

import type { Run, Schedule } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteSessionRepository, SqliteUserRepository } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";

const USER_ID = "owner";
const OTHER_USER_ID = "other";
const FAR_FUTURE = "2031-01-01T00:00:00.000Z";

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const schedule = (id: string, overrides: Partial<Schedule> = {}): Schedule => ({
  id,
  userId: USER_ID,
  name: `name ${id}`,
  cron: "0 9 * * *",
  timezone: "Europe/Berlin",
  prompt: `prompt ${id}`,
  originSessionId: "s0",
  status: "active",
  nextRunAt: "2030-01-01T08:00:00.000Z",
  createdAt: "2029-12-01T00:00:00.000Z",
  ...overrides,
});

const run = (id: string, overrides: Partial<Run> = {}): Run => ({
  id,
  userId: USER_ID,
  scheduleId: "a",
  sessionId: "rs",
  fireTime: "2030-01-01T08:00:00.000Z",
  status: "succeeded",
  error: null,
  startedAt: "2030-01-01T08:00:01.000Z",
  finishedAt: "2030-01-01T08:00:09.000Z",
  ...overrides,
});

/** Foreign keys need the other user, and a Session for each user's origin and Runs. */
async function seedSessions(): Promise<void> {
  const users = new SqliteUserRepository(db);
  const sessions = new SqliteSessionRepository(db);
  const createdAt = "2029-11-01T00:00:00.000Z";
  await users.upsert(OTHER_USER_ID, createdAt);
  for (const [id, userId] of [
    ["s0", USER_ID],
    ["rs", USER_ID],
    ["s0-other", OTHER_USER_ID],
    ["rs-other", OTHER_USER_ID],
  ] as const) {
    await sessions.insert({ id, userId, channel: "api", createdAt });
  }
}

async function setup() {
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway: FakeModelGateway.steps([]) });
  await seedSessions();
  await evalApp.schedules.insert(schedule("a"));
  await evalApp.schedules.insert(schedule("b", { createdAt: "2029-12-02T00:00:00.000Z" }));
  await evalApp.schedules.insert(schedule("x", { userId: OTHER_USER_ID }));
  return evalApp;
}

const patch = (app: Awaited<ReturnType<typeof setup>>["app"], id: string, body: unknown) =>
  app.request(`/schedules/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("GET /schedules lists only the caller's Schedules, oldest first", async () => {
  const { app } = await setup();

  const res = await app.request("/schedules");

  expect(res.status).toBe(200);
  const body = (await res.json()) as Array<Record<string, unknown>>;
  expect(body.map((s) => s.id)).toEqual(["a", "b"]);
  expect(body[0]).toEqual({
    id: "a",
    name: "name a",
    sessionId: "s0",
    cron: "0 9 * * *",
    timezone: "Europe/Berlin",
    prompt: "prompt a",
    status: "active",
    nextRunAt: "2030-01-01T08:00:00.000Z",
    createdAt: "2029-12-01T00:00:00.000Z",
  });
});

test("DELETE /schedules/:id removes it so it is never due again", async () => {
  const { app, schedules } = await setup();

  const res = await app.request("/schedules/a", { method: "DELETE" });

  expect(res.status).toBe(204);
  expect(await schedules.findById(USER_ID, "a")).toBeNull();
  expect((await schedules.listDue(FAR_FUTURE)).map((s) => s.id).toSorted()).toEqual(["b", "x"]);
});

test("DELETE another user's or an unknown Schedule id is 404 and deletes nothing", async () => {
  const { app, schedules } = await setup();

  const other = await app.request("/schedules/x", { method: "DELETE" });
  const unknown = await app.request("/schedules/nope", { method: "DELETE" });

  expect(other.status).toBe(404);
  expect(unknown.status).toBe(404);
  expect(await schedules.findById(OTHER_USER_ID, "x")).not.toBeNull();
});

test("PATCH pauses a Schedule so it is no longer due, and resume brings it back", async () => {
  const { app, schedules } = await setup();

  const paused = await patch(app, "a", { status: "paused" });

  expect(paused.status).toBe(200);
  expect(await paused.json()).toMatchObject({ id: "a", status: "paused" });
  expect((await schedules.listDue(FAR_FUTURE)).map((s) => s.id).toSorted()).toEqual(["b", "x"]);

  const resumed = await patch(app, "a", { status: "active" });

  expect(await resumed.json()).toMatchObject({ id: "a", status: "active" });
  expect((await schedules.listDue(FAR_FUTURE)).map((s) => s.id).toSorted()).toEqual([
    "a",
    "b",
    "x",
  ]);
});

test("resuming a long-paused Schedule moves its next fire time to the future instead of firing at once", async () => {
  const { app, schedules } = await setup();
  await schedules.insert(
    schedule("stale", {
      status: "paused",
      nextRunAt: "2020-01-01T08:00:00.000Z",
      createdAt: "2029-12-03T00:00:00.000Z",
    }),
  );

  const resumed = await patch(app, "stale", { status: "active" });

  const view = (await resumed.json()) as { nextRunAt: string };
  expect(Date.parse(view.nextRunAt)).toBeGreaterThan(Date.now());
  expect((await schedules.listDue(new Date().toISOString())).map((s) => s.id)).not.toContain(
    "stale",
  );
});

test("PATCH another user's Schedule id is 404 and changes nothing", async () => {
  const { app, schedules } = await setup();

  const res = await patch(app, "x", { status: "paused" });

  expect(res.status).toBe(404);
  expect((await schedules.findById(OTHER_USER_ID, "x"))?.status).toBe("active");
});

test("PATCH with an invalid body is 400", async () => {
  const { app } = await setup();

  expect((await patch(app, "a", { status: "deleted" })).status).toBe(400);
  expect((await patch(app, "a", {})).status).toBe(400);
  expect((await app.request("/schedules/a", { method: "PATCH", body: "not json" })).status).toBe(
    400,
  );
});

test("GET /runs lists only the caller's Runs, newest first, and can filter by Schedule", async () => {
  const { app, runs } = await setup();
  await runs.insert(run("r1", { startedAt: "2030-01-01T08:00:01.000Z" }));
  await runs.insert(
    run("r2", {
      scheduleId: "b",
      startedAt: "2030-01-02T08:00:01.000Z",
      status: "failed",
      error: "boom",
    }),
  );
  await runs.insert(run("r3", { userId: OTHER_USER_ID }));

  const all = (await (await app.request("/runs")).json()) as Array<Record<string, unknown>>;
  const one = (await (await app.request("/runs?scheduleId=a")).json()) as Array<
    Record<string, unknown>
  >;

  expect(all.map((r) => r.id)).toEqual(["r2", "r1"]);
  expect(one.map((r) => r.id)).toEqual(["r1"]);
  expect(all[0]).toEqual({
    id: "r2",
    scheduleId: "b",
    sessionId: "rs",
    fireTime: "2030-01-01T08:00:00.000Z",
    status: "failed",
    error: "boom",
    startedAt: "2030-01-02T08:00:01.000Z",
    finishedAt: "2030-01-01T08:00:09.000Z",
  });
});

test("GET /runs keeps one status and stops at the limit", async () => {
  const { app, runs } = await setup();
  await runs.insert(run("old", { startedAt: "2030-01-01T08:00:01.000Z", status: "failed" }));
  await runs.insert(run("new", { startedAt: "2030-01-02T08:00:01.000Z", status: "failed" }));
  await runs.insert(run("ok", { startedAt: "2030-01-03T08:00:01.000Z" }));
  const ids = async (query: string) =>
    ((await (await app.request(`/runs?${query}`)).json()) as { id: string }[]).map((r) => r.id);

  expect(await ids("status=failed")).toEqual(["new", "old"]);
  expect(await ids("limit=2")).toEqual(["ok", "new"]);
  expect(await ids("scheduleId=a&status=failed&limit=1")).toEqual(["new"]);
});

test.each(["status=lost", "limit=0", "limit=two"])("GET /runs refuses %s", async (query) => {
  const { app } = await setup();

  expect((await app.request(`/runs?${query}`)).status).toBe(400);
});
