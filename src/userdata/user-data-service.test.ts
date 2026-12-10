import { expect, test } from "bun:test";

import type {
  AuditEntry,
  IAuditLog,
  IAuditTombstoner,
  IUnitOfWork,
  IUserDataSource,
} from "@june/core";
import { USER_DELETED_ACTION } from "@june/core";

import { UserDataService } from "./user-data-service.ts";

const NOW = new Date("2026-03-01T12:00:00.000Z");
const TOMBSTONE = "tombstone:abc";

function source(
  name: string,
  log: string[],
  overrides: Partial<IUserDataSource> = {},
): IUserDataSource {
  return {
    name,
    tables: [name],
    export: async (userId) => ({ rows: [`${name} of ${userId}`] }),
    delete: async () => {
      log.push(`delete ${name}`);
      return 2;
    },
    ...overrides,
  };
}

function setup(sources: (log: string[]) => IUserDataSource[]) {
  const log: string[] = [];
  const appended: AuditEntry[] = [];
  const audit: IAuditLog = { append: async (entry) => void appended.push(entry) };
  const tombstoner: IAuditTombstoner = {
    tombstoneUser: async () => {
      log.push("tombstone");
      return { tombstone: TOMBSTONE, rows: 5 };
    },
  };
  const uow: IUnitOfWork = { run: async (fn) => fn() };
  const service = new UserDataService({
    sources: sources(log),
    unitOfWork: uow,
    tombstoner,
    audit,
    clock: { now: () => NOW },
    ids: { next: () => "id", nextTraceId: () => "t".repeat(32) },
  });
  return { service, log, appended };
}

test("export holds one key per source, the user and the time", async () => {
  const { service } = setup((log) => [source("messages", log), source("memories", log)]);

  const result = await service.export("me");

  expect(result).toEqual({
    userId: "me",
    exportedAt: "2026-03-01T12:00:00.000Z",
    sources: { messages: { rows: ["messages of me"] }, memories: { rows: ["memories of me"] } },
  });
});

test("delete runs the sources in order, then tombstones the audit log, and reports each count", async () => {
  const { service, log } = setup((l) => [source("tool_calls", l), source("sessions", l)]);

  const report = await service.delete("me");

  expect(log).toEqual(["delete tool_calls", "delete sessions", "tombstone"]);
  expect(report).toEqual({
    counts: { tool_calls: 2, sessions: 2 },
    auditRowsTombstoned: 5,
    tombstone: TOMBSTONE,
  });
});

test("delete leaves exactly one user.deleted audit row, under the tombstone, holding only a hash", async () => {
  const { service, appended } = setup((l) => [source("sessions", l)]);

  await service.delete("me");

  expect(appended).toHaveLength(1);
  const [entry] = appended;
  expect(entry?.action).toBe(USER_DELETED_ACTION);
  expect(entry?.envelope.userId).toBe(TOMBSTONE);
  expect(entry?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(entry)).not.toContain('me"');
});

test("a failing source stops the delete: no tombstone, no audit row, and the error is rethrown", async () => {
  const { service, log, appended } = setup((l) => [
    source("a", l),
    source("b", l, { delete: async () => Promise.reject(new Error("disk full")) }),
    source("c", l),
  ]);

  await expect(service.delete("me")).rejects.toThrow("disk full");

  expect(log).toEqual(["delete a"]);
  expect(appended).toEqual([]);
});

test("two sources with the same name are refused when the service is built", () => {
  expect(() => setup((l) => [source("a", l), source("a", l)])).toThrow(/duplicate/i);
});
