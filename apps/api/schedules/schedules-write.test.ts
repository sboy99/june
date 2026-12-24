import { afterEach, beforeEach, expect, test } from "bun:test";

import { scheduleSchema } from "@june/contracts/schedules";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteSessionRepository, SqliteUserRepository } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";

const USER_ID = "owner";
const NOW = "2030-01-01T06:00:00.000Z";

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function setup() {
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps([]),
    clock: { now: () => new Date(NOW) },
  });
  await new SqliteUserRepository(db).upsert("other", NOW);
  const sessions = new SqliteSessionRepository(db);
  await sessions.insert({ id: "mine", userId: USER_ID, channel: "api", createdAt: NOW });
  await sessions.insert({ id: "theirs", userId: "other", channel: "api", createdAt: NOW });
  const send = (method: string, path: string, body?: unknown) =>
    evalApp.app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const create = (fields: Record<string, unknown> = {}) =>
    send("POST", "/schedules", { cron: "0 9 * * *", prompt: "check the depot", ...fields });
  const created = async (fields: Record<string, unknown> = {}) =>
    scheduleSchema.parse(await (await create(fields)).json());
  return { ...evalApp, send, create, created };
}

test("POST /schedules stores a Schedule with the server's next run and the chosen thread", async () => {
  const { create, send } = await setup();

  const res = await create({
    name: "Depot",
    timezone: "Europe/Berlin",
    sessionId: "mine",
  });

  expect(res.status).toBe(201);
  const body = scheduleSchema.parse(await res.json());
  expect(body).toMatchObject({
    name: "Depot",
    cron: "0 9 * * *",
    timezone: "Europe/Berlin",
    prompt: "check the depot",
    sessionId: "mine",
    status: "active",
    nextRunAt: "2030-01-01T08:00:00.000Z",
    createdAt: NOW,
  });
  expect(await (await send("GET", "/schedules")).json()).toEqual([body]);
});

test("POST without a name, timezone or thread derives the name, reads UTC and opens a thread", async () => {
  const { created, sessions } = await setup();

  const body = await created({ prompt: "summarise the night's radio traffic." });

  expect(body).toMatchObject({
    name: "Summarise the night's",
    timezone: "UTC",
    nextRunAt: "2030-01-01T09:00:00.000Z",
  });
  expect((await sessions.get(USER_ID, body.sessionId ?? "")).channel).toBe("api");
});

test("POST with another user's or an unknown thread is 404 and stores nothing", async () => {
  const { create, schedules } = await setup();

  expect((await create({ sessionId: "theirs" })).status).toBe(404);
  expect((await create({ sessionId: "nope" })).status).toBe(404);
  expect(await schedules.listByUser(USER_ID)).toEqual([]);
});

test.each([
  ["an unreadable cron", { cron: "every day" }, "Invalid cron"],
  ["an unknown timezone", { timezone: "Moon/Base" }, "Invalid timezone"],
  ["fires under 15 minutes apart", { cron: "*/10 * * * *" }, "Too frequent"],
  ["an uneven cron with a short gap", { cron: "0,10 * * * *" }, "Too frequent"],
  ["a secret in the prompt", { prompt: "log in with sk-abcdefghijklmnopqrstuv" }, "secrets"],
  ["a card number in the prompt", { prompt: "pay with 4111 1111 1111 1111" }, "secrets"],
  ["a secret in the name", { name: "ghp_abcdefghijklmnopqrstuv" }, "secrets"],
  ["an email in the prompt", { prompt: "write to ada@example.com" }, "personal details"],
  ["a phone number in the name", { name: "call 415-555-0134" }, "personal details"],
])("POST with %s is 422 and stores nothing", async (_, fields, reason) => {
  const { create, schedules } = await setup();

  const res = await create(fields);

  expect(res.status).toBe(422);
  expect(((await res.json()) as { error: string }).error).toContain(reason);
  expect(await schedules.listByUser(USER_ID)).toEqual([]);
});

test("PATCH checks only the fields changed, so an old Schedule can still be renamed or re-timed", async () => {
  const { created, send, schedules } = await setup();
  const before = await created();
  const prompt = "write to ada@example.com";
  await schedules.update(USER_ID, before.id, { prompt }, 20);

  const res = await send("PATCH", `/schedules/${before.id}`, {
    name: "Renamed",
    cron: "30 7 * * *",
    prompt,
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ name: "Renamed", cron: "30 7 * * *", prompt });
});

test.each([
  [{ cron: "0 9 * * *" }, "prompt is required"],
  [{ prompt: "look" }, "cron is required"],
  [{ cron: "0 9 * * *", prompt: "look", sessionId: 7 }, "sessionId: "],
  [{ cron: "0 9 * * *", prompt: "look", name: "  " }, "name: "],
  [["look"], "send a JSON object"],
])("POST %o is 400 and says what is wrong", async (body, reason) => {
  const { send } = await setup();

  const res = await send("POST", "/schedules", body);

  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: string }).error).toContain(reason);
});

test("POST with a missing prompt or a body that is not JSON is 400", async () => {
  const { send, app } = await setup();

  expect((await send("POST", "/schedules", { cron: "0 9 * * *" })).status).toBe(400);
  expect((await app.request("/schedules", { method: "POST", body: "nope" })).status).toBe(400);
});

test("the 21st active Schedule is refused; paused ones do not count", async () => {
  const { create, created, send } = await setup();
  const first = await created({ sessionId: "mine" });
  await send("PATCH", `/schedules/${first.id}`, { status: "paused" });
  for (let i = 0; i < 20; i++) expect((await create({ sessionId: "mine" })).status).toBe(201);

  const over = await create({ sessionId: "mine" });
  const resumed = await send("PATCH", `/schedules/${first.id}`, { status: "active" });

  expect(over.status).toBe(422);
  expect(resumed.status).toBe(422);
  const list = (await (await send("GET", "/schedules")).json()) as Array<{ status: string }>;
  expect(list.filter((s) => s.status === "active")).toHaveLength(20);
});

test("PATCH changes the fields named and recomputes the next run when the cron changes", async () => {
  const { created, send } = await setup();
  const before = await created({ name: "Depot", sessionId: "mine" });

  const res = await send("PATCH", `/schedules/${before.id}`, {
    cron: "30 7 * * *",
    prompt: "count the fuel",
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    ...before,
    cron: "30 7 * * *",
    prompt: "count the fuel",
    nextRunAt: "2030-01-01T07:30:00.000Z",
  });
});

test("PATCH of the name, thread or an unchanged cron leaves the next run alone", async () => {
  const { created, send, schedules } = await setup();
  const before = await created();
  const due = "2030-01-01T05:00:00.000Z";
  await schedules.update(USER_ID, before.id, { nextRunAt: due }, 20);

  const res = await send("PATCH", `/schedules/${before.id}`, {
    name: "Renamed",
    sessionId: "mine",
    cron: before.cron,
    status: "active",
  });

  expect(await res.json()).toMatchObject({ name: "Renamed", sessionId: "mine", nextRunAt: due });
});

test.each([
  ["a cron under 15 minutes", { cron: "* * * * *" }, 422],
  ["an unreadable cron", { cron: "nope" }, 422],
  ["an unknown timezone", { timezone: "Moon/Base" }, 422],
  ["a secret", { prompt: "use sk-abcdefghijklmnopqrstuv" }, 422],
  ["an email", { prompt: "write to ada@example.com" }, 422],
  ["another user's thread", { sessionId: "theirs" }, 404],
  ["an empty body", {}, 400],
  ["an unknown status", { status: "off" }, 400],
])("PATCH with %s is refused and changes nothing", async (_, fields, status) => {
  const { created, send } = await setup();
  const before = await created();

  const res = await send("PATCH", `/schedules/${before.id}`, fields);

  expect(res.status).toBe(status);
  expect(await (await send("GET", "/schedules")).json()).toEqual([before]);
});

test("resuming a Schedule whose stored cron is too frequent is refused", async () => {
  const { created, send, schedules } = await setup();
  const before = await created();
  await schedules.update(USER_ID, before.id, { cron: "* * * * *", status: "paused" }, 20);

  const res = await send("PATCH", `/schedules/${before.id}`, { status: "active" });

  expect(res.status).toBe(422);
});

test("POST /schedules/:id/run queues one Run now and leaves the next run alone", async () => {
  const { created, send } = await setup();
  const before = await created();
  await send("PATCH", `/schedules/${before.id}`, { status: "paused" });

  const res = await send("POST", `/schedules/${before.id}/run`);

  expect(res.status).toBe(202);
  expect(await res.text()).toBe("");
  const jobs = db.rows("jobs").filter((job) => job.kind === "schedule.run");
  expect(jobs).toHaveLength(1);
  expect(JSON.parse(String(jobs[0]?.payload))).toMatchObject({
    userId: USER_ID,
    scheduleId: before.id,
    fireTime: NOW,
  });
  expect(await (await send("GET", "/schedules")).json()).toEqual([{ ...before, status: "paused" }]);
});

test("run now twice queues two Runs; an unknown Schedule is 404 and queues none", async () => {
  const { created, send } = await setup();
  const before = await created();

  expect((await send("POST", "/schedules/nope/run")).status).toBe(404);
  await send("POST", `/schedules/${before.id}/run`);
  await send("POST", `/schedules/${before.id}/run`);

  expect(db.rows("jobs").filter((job) => job.kind === "schedule.run")).toHaveLength(2);
});
