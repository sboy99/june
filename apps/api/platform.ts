import type { Config } from "@june/config";
import { safeErrorText } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { redactSecretsAndPii } from "@june/guard";
import { InMemoryMetrics, JsonLogger, MetricsFlusher, Tracer } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { JuneDb, SqliteAuditLog, SqliteUserRepository } from "@june/store";

import { createSpanExporter } from "./shared/span-exporter.ts";
import { startTracePrune } from "./shared/trace-prune.ts";

const METRICS_FLUSH_MS = 15_000;

/** The infrastructure every other subsystem is built on: storage, time, ids and observability. */
export async function createPlatform(config: Config) {
  const db = JuneDb.open(config.dbPath);
  const clock = new SystemClock();
  const ids = new UlidGenerator(clock);
  const metrics = new InMemoryMetrics();
  new MetricsFlusher(metrics, config.metricsFile, clock).start(METRICS_FLUSH_MS);
  const logger = new JsonLogger({
    level: config.logLevel,
    clock,
    redact: redactSecretsAndPii,
  });
  const { exporter, traces } = createSpanExporter(db, config.traceFile, (error) =>
    logger.error("span.export_failed", { error }),
  );
  // The timer is unref'd and the database closes last, so shutdown needs no hook for it.
  startTracePrune(traces, clock, (error) =>
    logger.error("span.prune_failed", { error: safeErrorText(error) }),
  );
  const tracer = new Tracer(exporter, clock);
  await new SqliteUserRepository(db).upsert(config.userId, clock.now().toISOString());
  // Passing the real Tracer as ITracer is the type-check that it satisfies the core interface.
  const audit = new SqliteAuditLog(db);
  const events = new InProcessEventBus();
  return { db, clock, ids, traces, tracer, metrics, logger, audit, events };
}

export type Platform = Awaited<ReturnType<typeof createPlatform>>;
