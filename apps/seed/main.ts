// Seed composition root: `bun run seed` loads sample data into june.db. With JUNE_FAKE_MODEL=1 it needs no network.
import { DEFAULT_SECRET_SCOPES, loadConfig, loadMemoryWriteConfig, SecretStore, systemProbes, validateStartup } from "@june/config";
import { InProcessEventBus } from "@june/events";
import { FileSpanExporter, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { SessionManager } from "@june/session";
import { JuneDb, SqliteAuditLog, SqliteMemoryRepository, SqliteMessageRepository, SqliteSessionRepository, SqliteUserRepository } from "@june/store";
import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { createModels } from "@app/api/shared/models.ts";
import { seedSampleData } from "./seed.ts";

const env = process.env;
const secrets = new SecretStore(env, { ...DEFAULT_SECRET_SCOPES });
await validateStartup({ env, secrets, probes: systemProbes });
const config = loadConfig(env);
const clock = new SystemClock();
const ids = new UlidGenerator(clock);
const db = JuneDb.open(config.dbPath);
try {
  const audit = new SqliteAuditLog(db);
  const models = createModels({ config, env, secrets, tracer: new Tracer(new FileSpanExporter(config.traceFile), clock), clock, audit });
  const memories = new SqliteMemoryRepository(db);
  const { writer } = createMemoryWrite({
    repo: memories,
    embedder: models.embedder,
    wantedVersion: models.embedVersion,
    audit,
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig(env),
    clock,
    ids,
  });
  const result = await seedSampleData({
    userId: config.userId,
    users: new SqliteUserRepository(db),
    sessions: new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db), ids, clock),
    memories,
    writer,
    clock,
    ids,
  });
  process.stdout.write(result.seeded ? `seeded ${result.memories} memories and one session for ${config.userId}\n` : `${config.userId} already has memories; nothing seeded\n`);
} finally {
  db.checkpoint();
  db.close();
}
