import { createModels } from "@app/api/shared/models.ts";
import { createDockerSandboxes } from "@app/api/shared/sandboxes.ts";
import { validateStartupWithDefaults } from "@app/api/shared/startup.ts";
import { loadConfig } from "@june/config";
import { type Envelope, type IIdGenerator, safeErrorText } from "@june/core";
import { Lifecycle } from "@june/lifecycle";
import {
  FanOutSpanExporter,
  FileSpanExporter,
  InMemoryMetrics,
  MetricsFlusher,
  Tracer,
} from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { PromptRegistry } from "@june/prompts";
import { JuneDb, SqliteAuditLog, SqliteTraceStore, SqliteWorkerHeartbeat } from "@june/store";

import { buildSweeps } from "./build-sweeps.ts";
import { createWorkerFromEnv } from "./create-worker-from-env.ts";
import { pollLoop, RUNNER_LOCK } from "./poll-loop.ts";
import { runsFromEnv } from "./runs-from-env.ts";
import { registerWorkerShutdown } from "./shutdown.ts";
import { log } from "./worker-log.ts";
import type { WorkerModels } from "./worker-models.ts";

const METRICS_FLUSH_MS = 15_000;

const startupEnvelope = (ids: IIdGenerator): Envelope => ({
  userId: "system",
  sessionId: "worker:start",
  traceId: ids.nextTraceId(),
  principal: "scheduler",
});

const SHUTDOWN_HOOK_TIMEOUT_MS = 40_000;

async function main(): Promise<void> {
  const env = process.env;
  const secrets = await validateStartupWithDefaults(env);
  const config = loadConfig(env);
  const clock = new SystemClock();
  const ids = new UlidGenerator(clock);
  const db = JuneDb.open(config.dbPath);
  // Both signals run these hooks in order; the worker's old `stopping` flag is the first one.
  const lifecycle = new Lifecycle({
    exit: (code) => process.exit(code),
    hookTimeoutMs: SHUTDOWN_HOOK_TIMEOUT_MS,
    onHookError: (name, error) => log(`shutdown hook ${name} failed: ${safeErrorText(error)}`),
  });
  try {
    const exporter = new FanOutSpanExporter(
      [new FileSpanExporter(config.workerTraceFile), new SqliteTraceStore(db)],
      (error) => log(`span export failed: ${safeErrorText(error)}`),
    );
    const metrics = new InMemoryMetrics();
    new MetricsFlusher(metrics, config.workerMetricsFile, clock).start(METRICS_FLUSH_MS);
    const services = createModels({
      config,
      env,
      secrets,
      tracer: new Tracer(exporter, clock),
      clock,
      audit: new SqliteAuditLog(db),
      metrics,
    });
    const models: WorkerModels = {
      ...services,
      prompts: new PromptRegistry(config.promptsDir),
      metrics,
    };
    const sandboxes = createDockerSandboxes(config, log);
    const worker = createWorkerFromEnv(
      config,
      db,
      exporter,
      models,
      await runsFromEnv(config, models, sandboxes),
      clock,
      ids,
    );
    const { queue, bus, lock, reindex } = worker;
    const heartbeat = new SqliteWorkerHeartbeat(db);
    const workerId = ids.next();
    let polling: Promise<void> = Promise.resolve();
    // The running job finishes, the loop stops, then leases and the runner lock are handed back.
    registerWorkerShutdown(lifecycle, {
      polling: () => polling,
      queue,
      releaseLocks: () => lock.releaseAll(),
      sandboxes,
      db,
    });
    lifecycle.listen(process);
    if (!(await lock.tryAcquire(RUNNER_LOCK))) {
      log("another worker holds the job-runner lock; exiting");
      process.exitCode = 1;
      await lifecycle.shutdown("lock held");
      return;
    }
    bus.subscribe("job.completed", (e) => log(`job ${e.payload.jobId} completed`));
    await queue.enqueue("noop");
    await reindex?.schedule(startupEnvelope(ids));
    // Extraction catches up on whatever the API queued while the worker was down, then keeps polling.
    polling = pollLoop(
      worker,
      buildSweeps(worker, db, lock, clock, ids),
      () => lifecycle.stopping,
      () => heartbeat.beat(workerId, clock.now().getTime()),
    );
    await polling;
    // Reached only after a signal: the hooks finish and the process exits.
    await lifecycle.shutdown("poll loop ended");
  } catch (error) {
    await lifecycle.shutdown("startup failed");
    throw error;
  }
}

if (import.meta.main) await main();
