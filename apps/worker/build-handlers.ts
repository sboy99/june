import {
  errorName,
  FEEDBACK_CLASSIFY_JOB,
  JOB_SPAN_PREFIX,
  REFLECTION_JOB,
  REINDEX_JOB,
  RUN_JOB,
  SESSION_SUMMARIZE_JOB,
  TURN_EXTRACT_JOB,
} from "@june/core";
import type { JobHandler } from "@june/jobs";
import type { Tracer } from "@june/obs";
import { TICK_LOCK } from "@june/scheduler";
import { enqueueSkillMine } from "@june/skills";

import { createExtractor } from "./extraction.ts";
import { createFeedback, type InferredFeedback } from "./feedback.ts";
import { createReflection, type Reflection } from "./reflection.ts";
import { createReindex, type Reindex } from "./reindex.ts";
import { type Runs, RunsFactory } from "./runs.ts";
import { createSessionSummarizer } from "./session-summary.ts";
import { createSkillHandlers } from "./skill-jobs";
import type { SpannedJobHandler, WorkerDeps, WorkerParts } from "./worker-types.ts";

const noop: JobHandler = async () => {};

/** Wraps a handler in its `job.<kind>` span, which ends (and carries any error) with the job. */
const traced =
  (tracer: Tracer, kind: string, handler: SpannedJobHandler): JobHandler =>
  async (job, envelope) => {
    const span = tracer.startSpan(`${JOB_SPAN_PREFIX}${kind}`, {
      traceId: envelope.traceId,
      attributes: { "job.id": job.id, "job.attempt": job.attempts },
    });
    try {
      await handler(job, envelope, span);
    } catch (error) {
      span.setError(errorName(error));
      throw error;
    } finally {
      span.end();
    }
  };

/** The handlers of every job kind this worker runs; Extraction and re-index only with `deps.extraction`. */
export function buildHandlers(
  deps: WorkerDeps,
  parts: WorkerParts,
): {
  handlers: Record<string, JobHandler>;
  reindex?: Reindex;
  runs?: Runs;
  reflection?: Reflection;
  feedback?: InferredFeedback;
} {
  const { tracer, bus, audit, queue, lock, clock, ids } = parts;
  const raw: Record<string, SpannedJobHandler> = { noop, ...deps.extraHandlers };
  const reindex = deps.extraction
    ? createReindex(deps.extraction, { db: deps.db, audit, queue, lock, clock })
    : undefined;
  if (deps.extraction) {
    const extractor = createExtractor(deps.extraction, {
      db: deps.db,
      audit,
      events: bus,
      tracer,
      clock,
      ids,
    });
    raw[TURN_EXTRACT_JOB] = (job, envelope, span) => extractor.handle(job, envelope, span);
  }
  if (reindex) {
    raw[REINDEX_JOB] = async (job, envelope) => {
      await reindex.reindexer.handle(job.payload, envelope);
    };
  }
  const runs = deps.runs
    ? new RunsFactory(deps.runs, {
        db: deps.db,
        audit,
        events: bus,
        tracer,
        clock,
        ids,
        tickLock: { tryAcquire: () => lock.tryAcquire(TICK_LOCK) },
      }).create()
    : undefined;
  if (runs) raw[RUN_JOB] = (job, envelope, span) => runs.handler.handle(job, envelope, span);
  const reflection = deps.reflection
    ? createReflection(deps.reflection, {
        db: deps.db,
        audit,
        events: bus,
        tracer,
        queue,
        lock,
        clock,
        ids,
      })
    : undefined;
  const mining = deps.skillMining && deps.skills && reflection;
  if (reflection) {
    raw[REFLECTION_JOB] = async (job, envelope, span) => {
      await reflection.reflector.handle(job, envelope, span);
      if (mining) await enqueueSkillMine(queue, job);
    };
  }
  if (deps.skills) {
    const skillHandlers = createSkillHandlers(
      {
        skills: deps.skills,
        ...(deps.skillMining ? { mining: deps.skillMining } : {}),
        ...(deps.skillStaging ? { staging: deps.skillStaging } : {}),
      },
      { db: deps.db, audit, events: bus, queue, clock, ids },
    );
    Object.assign(raw, skillHandlers);
  }
  const feedback = deps.feedback
    ? createFeedback(deps.feedback, { db: deps.db, clock, ids })
    : undefined;
  if (feedback)
    raw[FEEDBACK_CLASSIFY_JOB] = (job, envelope, span) =>
      feedback.classifier.handle(job, envelope, span);
  if (deps.sessionSummary) {
    const summarizer = createSessionSummarizer(deps.sessionSummary, {
      db: deps.db,
      audit,
      events: bus,
      clock,
    });
    raw[SESSION_SUMMARIZE_JOB] = (job, envelope, span) => summarizer.handle(job, envelope, span);
  }
  const handlers = Object.fromEntries(
    Object.entries(raw).map(([kind, handler]) => [kind, traced(tracer, kind, handler)]),
  );
  return {
    handlers,
    ...(reindex ? { reindex } : {}),
    ...(runs ? { runs } : {}),
    ...(reflection ? { reflection } : {}),
    ...(feedback ? { feedback } : {}),
  };
}
