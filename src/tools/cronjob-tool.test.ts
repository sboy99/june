import { expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type { Envelope, IScheduleRepository, Schedule } from "@june/core";

import { type CronjobDeps, CronjobTool } from "./cronjob-tool.ts";

const envelope: Envelope = { userId: "u", sessionId: "s1", traceId: "t", principal: "user" };
const NOW = Date.parse("2026-01-01T00:00:00Z");
const HOUR = 3_600_000;

function memoryRepo(): IScheduleRepository & { rows: Schedule[] } {
  const rows: Schedule[] = [];
  return {
    rows,
    insert: async (s) => void rows.push(s),
    insertIfUnderLimit: async (s, max) => {
      if (rows.filter((r) => r.userId === s.userId && r.status === "active").length >= max)
        return false;
      rows.push(s);
      return true;
    },
    findById: async (userId, id) => rows.find((s) => s.userId === userId && s.id === id) ?? null,
    listByUser: async (userId) => rows.filter((s) => s.userId === userId),
    delete: async (userId, id) => {
      const index = rows.findIndex((s) => s.userId === userId && s.id === id);
      if (index >= 0) rows.splice(index, 1);
      return index >= 0;
    },
    setStatus: async () => true,
    update: async () => "updated",
    listDue: async () => [],
  };
}

function build(overrides: Partial<CronjobDeps> = {}) {
  const schedules = memoryRepo();
  let n = 0;
  const tool = new CronjobTool({
    schedules,
    // Fires on the hour in UTC, whatever the expression; the interval check is tested separately.
    nextFireAfter: (cron, _tz, after) =>
      cron === "bad" ? null : (Math.floor(after / HOUR) + 1) * HOUR,
    redact: (text) => text.replaceAll("sk-secret", "[REDACTED]"),
    clock: fakeClock(NOW),
    ids: fakeIds(() => `id${++n}`),
    ...overrides,
  });
  return { tool, schedules };
}

const create = { action: "create", cron: "0 * * * *", timezone: "UTC", prompt: "check the build" };

test("create stores the Schedule with its next fire time and origin Session", async () => {
  const { tool, schedules } = build();

  const result = await tool.execute(create, envelope);

  expect(result.ok).toBe(true);
  expect(schedules.rows).toEqual([
    {
      id: "id1",
      userId: "u",
      name: "Check the build",
      cron: "0 * * * *",
      timezone: "UTC",
      prompt: "check the build",
      originSessionId: "s1",
      status: "active",
      nextRunAt: "2026-01-01T01:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ]);
  expect(result.output).toContain("id1");
});

test("a secret in the prompt is redacted before storage", async () => {
  const { tool, schedules } = build();

  await tool.execute({ ...create, prompt: "use sk-secret to deploy" }, envelope);

  expect(schedules.rows[0]?.prompt).toBe("use [REDACTED] to deploy");
});

test("an invalid cron or timezone is a failed result", async () => {
  const { tool, schedules } = build();

  const cron = await tool.execute({ ...create, cron: "bad" }, envelope);
  const zone = await tool.execute({ ...create, timezone: "Mars/Base" }, envelope);

  expect(cron.ok).toBe(false);
  expect(zone.ok).toBe(false);
  expect(schedules.rows).toHaveLength(0);
});

test("a missing create field is a failed result", async () => {
  const { tool } = build();

  expect((await tool.execute({ action: "create", cron: "0 * * * *" }, envelope)).ok).toBe(false);
});

test("an interval under 15 minutes is rejected", async () => {
  const { tool, schedules } = build({
    nextFireAfter: (_c, _z, after) => (Math.floor(after / 600_000) + 1) * 600_000,
  });

  const result = await tool.execute(create, envelope);

  expect(result.ok).toBe(false);
  expect(result.output).toContain("15 minutes");
  expect(schedules.rows).toHaveLength(0);
});

test("an uneven cron whose later gap is short is rejected", async () => {
  // Fires at :00 and :10 of each hour; the first gap after midnight is 10 minutes.
  const next = (_c: string, _z: string, after: number) => {
    const hour = Math.floor(after / HOUR) * HOUR;
    return [hour, hour + 600_000, hour + HOUR].find((t) => t > after) ?? null;
  };
  const { tool } = build({ nextFireAfter: next });

  expect((await tool.execute(create, envelope)).ok).toBe(false);
});

test("the 21st active Schedule is rejected", async () => {
  const { tool, schedules } = build();
  for (let i = 0; i < 20; i++) expect((await tool.execute(create, envelope)).ok).toBe(true);

  const result = await tool.execute(create, envelope);

  expect(result.ok).toBe(false);
  expect(result.output).toContain("20");
  expect(schedules.rows).toHaveLength(20);
});

test("list shows only the caller's Schedules", async () => {
  const { tool } = build();
  await tool.execute(create, envelope);
  await tool.execute(create, { ...envelope, userId: "other" });

  const result = await tool.execute({ action: "list" }, envelope);

  expect(result.output).toContain("id1");
  expect(result.output).not.toContain("id2");
});

test("delete removes a Schedule and fails for an unknown id", async () => {
  const { tool, schedules } = build();
  await tool.execute(create, envelope);

  const missing = await tool.execute({ action: "delete", id: "nope" }, envelope);
  const removed = await tool.execute({ action: "delete", id: "id1" }, envelope);

  expect(missing.ok).toBe(false);
  expect(removed.ok).toBe(true);
  expect(schedules.rows).toHaveLength(0);
});

test("an Unattended Principal is refused", async () => {
  const { tool, schedules } = build();

  for (const principal of ["scheduler", "subagent"] as const) {
    const result = await tool.execute(create, { ...envelope, principal });
    expect(result.ok).toBe(false);
  }
  expect(schedules.rows).toHaveLength(0);
});

test("it is a high-risk tool named cronjob", () => {
  const { tool } = build();

  expect([tool.name, tool.risk]).toEqual(["cronjob", "high"]);
});
