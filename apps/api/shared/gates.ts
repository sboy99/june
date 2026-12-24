import type { IAuditLog, IClock, IEventBus, IGuard, IMetrics, ITracer } from "@june/core";
import { errorName, SPAN_ATTRIBUTE, SPAN_NAME } from "@june/core";
import {
  EmptyMemoryCheck,
  GuardPipeline,
  PiiPatternCheck,
  ProvenanceCheck,
  SecretPatternCheck,
  SizeCapCheck,
  StreamBlockedError,
  StreamGuard,
} from "@june/guard";
import { ReplyBlockedError, type TurnGates } from "@june/turn";

/** Adapts Gate 1 (an `IGuard`) to the Turn's `input` seam. */
export function inputGate(guard: IGuard): TurnGates["input"] {
  return async (content, envelope) => {
    const verdict = await guard.check({ gate: 1, envelope, content });
    switch (verdict.action) {
      case "allow":
        return { action: "allow", text: content, redactions: [] };
      case "redact":
        return { action: "allow", text: verdict.content, redactions: verdict.redactions };
      case "deny":
        return { action: "deny", message: verdict.reason };
      case "ask":
        return { action: "deny", message: verdict.reason };
    }
  };
}

/** Adapts Gate 4 (`StreamGuard`) to the Turn's `reply` seam: a cut stream ends the Turn with `ReplyBlockedError`. */
export function replyGate(streamGuard: StreamGuard, tracer: ITracer): TurnGates["reply"] {
  return async function* (stream, envelope, turn) {
    const span = tracer.startSpan(SPAN_NAME.gate4, {
      traceId: envelope.traceId,
      parent: turn.parent,
    });
    try {
      let verdict = "allow";
      yield* streamGuard.guard(stream, envelope, (redactions) => {
        if (redactions.length > 0) verdict = "redact";
        turn.onRedactions(redactions);
      });
      span.setAttribute(SPAN_ATTRIBUTE.gate4Verdict, verdict);
    } catch (error) {
      span.setError(errorName(error));
      if (error instanceof StreamBlockedError) {
        span.setAttribute(SPAN_ATTRIBUTE.gate4Verdict, "deny");
        throw new ReplyBlockedError(error.message);
      }
      throw error;
    } finally {
      span.end();
    }
  };
}

export interface GateDeps {
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: IClock;
  readonly tracer: ITracer;
  /** Gate 1 size cap. */
  readonly inputMaxChars: number;
  /** Counts Gate 1 and Gate 4 verdicts. */
  readonly metrics?: IMetrics;
}

/**
 * Factory for the production Gate 1 and Gate 4 wiring. The API and the red-team evals both call
 * this, so an eval cannot run against guards that differ from production.
 */
export function createGates({
  audit,
  events,
  clock,
  tracer,
  inputMaxChars,
  metrics,
}: GateDeps): TurnGates {
  const gate1 = new GuardPipeline(
    1,
    [new SizeCapCheck(inputMaxChars), new SecretPatternCheck(), new PiiPatternCheck()],
    audit,
    events,
    clock,
    metrics,
  );
  const gate4 = new GuardPipeline(4, [new SecretPatternCheck()], audit, events, clock, metrics);
  return { input: inputGate(gate1), reply: replyGate(new StreamGuard(gate4), tracer) };
}

export interface Gate3Deps {
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly clock: IClock;
  /** Gate 3 size cap per Memory (`JUNE_MEMORY_MAX_CHARS`). */
  readonly maxChars: number;
}

/**
 * Factory for Gate 3, the memory-write gate: size cap, secrets, PII, Provenance, then the empty
 * check over the redacted content. It returns verdicts only; `MemoryWriter` records them.
 */
export function createGate3({ audit, events, clock, maxChars }: Gate3Deps): IGuard {
  return new GuardPipeline(
    3,
    [
      new SizeCapCheck(maxChars),
      new SecretPatternCheck(),
      new PiiPatternCheck(),
      new ProvenanceCheck(),
      new EmptyMemoryCheck(),
    ],
    audit,
    events,
    clock,
  );
}

/**
 * Gate 3 for Session summaries: secrets and PII are redacted before the summary is stored. The
 * summarizer caps the length itself, and a summary has no Provenance to check.
 */
export function createSummaryGate3({
  audit,
  events,
  clock,
}: Pick<Gate3Deps, "audit" | "events" | "clock">): IGuard {
  return new GuardPipeline(
    3,
    [new SecretPatternCheck(), new PiiPatternCheck(), new EmptyMemoryCheck()],
    audit,
    events,
    clock,
  );
}

/** Gate 3 size cap per Skill file (`SKILL.md` or one test). */
export const SKILL_FILE_MAX_CHARS = 8_000;

/**
 * Gate 3 for Skill drafts: size cap, secrets and PII over `SKILL.md` and each test. It returns
 * verdicts only; the miner writes nothing unless every file is `allow`.
 */
export function createSkillGate3({
  audit,
  events,
  clock,
}: Pick<Gate3Deps, "audit" | "events" | "clock">): IGuard {
  return new GuardPipeline(
    3,
    [
      new SizeCapCheck(SKILL_FILE_MAX_CHARS),
      new SecretPatternCheck(),
      new PiiPatternCheck(),
      new EmptyMemoryCheck(),
    ],
    audit,
    events,
    clock,
  );
}
