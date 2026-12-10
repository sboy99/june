import { afterEach, expect, test } from "bun:test";

import { JuneDb } from "./june-db.ts";
import { SqliteAuditLog } from "./sqlite-audit-log.ts";
import { SqliteAuditTombstoner } from "./sqlite-audit-tombstoner.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

async function seeded(): Promise<JuneDb> {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const audit = new SqliteAuditLog(db);
  for (const [userId, action] of [
    ["me", "gate.denied"],
    ["me", "tool.allowed"],
    ["other", "gate.denied"],
  ] as const) {
    await audit.append({
      envelope: { userId, sessionId: `s-${userId}`, traceId: `t-${action}`, principal: "user" },
      action,
      payloadHash: `hash-${action}`,
      occurredAt: "2026-01-01T00:00:00.000Z",
    });
  }
  return db;
}

test("tombstoning replaces only the user's user_id and every other column stays byte for byte", async () => {
  const db = await seeded();
  const before = db.rows("audit_log");

  const { tombstone, rows } = await new SqliteAuditTombstoner(db).tombstoneUser("me");

  const after = db.rows("audit_log");
  expect(rows).toBe(2);
  expect(tombstone).toMatch(/^tombstone:[0-9a-f]{64}$/);
  expect(after.map((row) => row.user_id)).toEqual([tombstone, tombstone, "other"]);
  const withoutUser = (row: Record<string, unknown>) => ({ ...row, user_id: undefined });
  expect(after.map(withoutUser)).toEqual(before.map(withoutUser));
});

test("the same user always gets the same tombstone, and the user id cannot be read from it", async () => {
  const db = await seeded();
  const tombstoner = new SqliteAuditTombstoner(db);

  const first = await tombstoner.tombstoneUser("me");
  const again = await tombstoner.tombstoneUser("me");
  const other = await tombstoner.tombstoneUser("other");

  expect(again).toEqual({ tombstone: first.tombstone, rows: 0 });
  expect(other.tombstone).not.toBe(first.tombstone);
  expect(first.tombstone).not.toContain("me");
});

test("the database refuses any audit update that is not a tombstone of the user column", async () => {
  const db = await seeded();

  expect(() => db.exec("UPDATE audit_log SET action = 'x' WHERE user_id = 'me'")).toThrow(
    /append-only/,
  );
  expect(() =>
    db.exec("UPDATE audit_log SET user_id = 'someone-else' WHERE user_id = 'me'"),
  ).toThrow(/append-only/);
  expect(() =>
    db.exec(
      "UPDATE audit_log SET user_id = 'tombstone:ab', payload_hash = 'x' WHERE user_id = 'me'",
    ),
  ).toThrow(/append-only/);
  expect(() => db.exec("DELETE FROM audit_log")).toThrow(/append-only/);
  await new SqliteAuditTombstoner(db).tombstoneUser("me");
  expect(() =>
    db.exec("UPDATE audit_log SET user_id = 'tombstone:cd' WHERE user_id LIKE 'tombstone:%'"),
  ).toThrow(/append-only/);
});
