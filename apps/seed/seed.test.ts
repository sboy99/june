import { afterEach, expect, test } from "bun:test";

import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig } from "@june/config";
import { fakeClock, fakeIds } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder } from "@june/gateway";
import { SessionManager } from "@june/session";
import {
  JuneDb,
  SqliteAuditLog,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";

import { seedSampleData } from "./seed.ts";

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const clock = fakeClock("2026-01-01T00:00:00.000Z");
  const ids = fakeIds();
  const memories = new SqliteMemoryRepository(db);
  const messages = new SqliteMessageRepository(db);
  const { writer } = createMemoryWrite({
    repo: memories,
    embedder: new FakeEmbedder(),
    wantedVersion: { model: "fake-embed", dim: 8 },
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
    clock,
    ids,
  });
  const deps = {
    userId: "local",
    users: new SqliteUserRepository(db),
    sessions: new SessionManager(new SqliteSessionRepository(db), messages, ids, clock),
    memories,
    writer,
    clock,
    ids,
  };
  return { deps, db, memories, messages };
}

test("seeding loads a session with messages and live memories for the user", async () => {
  const { deps, memories, messages } = setup();

  const result = await seedSampleData(deps);

  expect(result.seeded).toBe(true);
  const live = await memories.listLive("local", "2026-01-01T00:00:00.000Z");
  expect(live.length).toBe(result.memories);
  expect(live.length).toBeGreaterThan(0);
  expect((await messages.listBySession("local", result.sessionId!)).length).toBeGreaterThan(0);
});

test("seeding twice adds nothing the second time", async () => {
  const { deps, memories } = setup();
  await seedSampleData(deps);
  const before = (await memories.listLive("local", "2026-01-01T00:00:00.000Z")).length;

  const second = await seedSampleData(deps);

  expect(second.seeded).toBe(false);
  expect((await memories.listLive("local", "2026-01-01T00:00:00.000Z")).length).toBe(before);
});
