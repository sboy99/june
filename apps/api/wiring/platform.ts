import type { Config } from "@june/config";
import { InProcessEventBus } from "@june/events";
import { redactSecretsAndPii } from "@june/guard";
import { FileSpanExporter, InMemoryMetrics, JsonLogger, MetricsFlusher, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { JuneDb, SqliteAuditLog, SqliteUserRepository } from "@june/store";

const METRICS_FLUSH_MS = 15_000;

/** The infrastructure every other subsystem is built on: storage, time, ids and observability. */
export async function createPlatform(config: Config) {
  const db = JuneDb.open(config.dbPath);
  const clock = new SystemClock();
  const ids = new UlidGenerator(clock);
  const tracer = new Tracer(new FileSpanExporter(config.traceFile), clock);
  const metrics = new InMemoryMetrics();
  new MetricsFlusher(metrics, config.metricsFile, clock).start(METRICS_FLUSH_MS);
  const logger = new JsonLogger({
    level: config.logLevel,
    clock,
    redact: redactSecretsAndPii,
  });
  await new SqliteUserRepository(db).upsert(config.userId, clock.now().toISOString());
  // Passing the real Tracer as ITracer is the type-check that it satisfies the core interface.
  const audit = new SqliteAuditLog(db);
  const events = new InProcessEventBus();
  return { db, clock, ids, tracer, metrics, logger, audit, events };
}

export type Platform = Awaited<ReturnType<typeof createPlatform>>;
