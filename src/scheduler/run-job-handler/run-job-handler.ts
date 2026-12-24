import {
  createToolCallRecorder,
  errorName,
  mergeRedactions,
  safeErrorText,
  sha256Hex,
  SKILL_TOOLS,
  SPAN_ATTRIBUTE,
} from "@june/core";
import type {
  Channel,
  Envelope,
  IClock,
  ITraceSpan,
  JobRecord,
  Redaction,
  Run,
  RunPayload,
  Schedule,
  SkillMatch,
  StopReason,
} from "@june/core";

import type { Alert, Conclusion, Outcome } from "./conclusion-builder.ts";
import { createRunJobParts, type RunJobParts } from "./run-job-parts.ts";
import type { RunJobHandlerDeps } from "./types.ts";

const RUN_CHANNEL: Channel = "scheduler";

/**
 * Runs one firing of a Schedule: a fresh Session on the `scheduler` channel, the Loop under the
 * scheduler Policy, and the result appended to the Schedule's origin Session as a scheduled result.
 */
export class RunJobHandler {
  private readonly clock: IClock;

  constructor(
    private readonly deps: RunJobHandlerDeps,
    private readonly parts: RunJobParts = createRunJobParts(deps),
  ) {
    this.clock = deps.clock;
  }

  public async handle(job: JobRecord, envelope: Envelope, span: ITraceSpan): Promise<void> {
    const payload = this.parts.payloads.parse(job.payload);
    const schedule = await this.deps.schedules.findById(payload.userId, payload.scheduleId);
    // A Run asked for by hand works on a paused Schedule.
    if (!schedule || (schedule.status !== "active" && payload.manualId === undefined)) {
      await this.auditSkipped(payload, envelope, schedule ? "paused" : "deleted");
      return;
    }
    const run = await this.startRun(schedule, payload);
    if (run.status !== "running") return;
    const runEnvelope: Envelope = {
      userId: schedule.userId,
      sessionId: run.sessionId,
      traceId: envelope.traceId,
      principal: "scheduler",
    };
    span.setAttribute("run.id", run.id);
    // Filled as the Loop runs, so a failed attempt still reports what it was denied.
    const denied = new Map<string, number>();
    // Set once its alert is posted, so a failure after that posts no second one.
    let announced: Conclusion | undefined;
    try {
      const outcome = await this.execute(schedule, runEnvelope, span, denied);
      await this.conclude(
        schedule,
        run,
        runEnvelope,
        this.parts.conclusions.build(outcome, runEnvelope.traceId),
        (conclusion) => (announced = conclusion),
      );
    } catch (error) {
      // A retry reuses this Run; only the last attempt marks it failed and alerts.
      if (job.attempts >= job.maxAttempts) {
        if (announced) {
          // The user has been told how it ended; the Run is closed to match.
          await this.finish(run, announced.status, announced.error);
          throw error;
        }
        await this.finish(run, "failed", safeErrorText(error));
        // Error class name only: the message may hold args or output.
        await this.alert(
          schedule,
          run,
          runEnvelope,
          this.parts.conclusions.failureAlert(
            `${errorName(error)} after ${job.attempts} attempts`,
            denied,
          ),
        );
      }
      throw error;
    }
  }

  private async alert(
    schedule: Schedule,
    run: Run,
    envelope: Envelope,
    alert: Alert,
  ): Promise<void> {
    await this.deps.alerter.alert({
      userId: schedule.userId,
      scheduleId: schedule.id,
      runId: run.id,
      originSessionId: schedule.originSessionId,
      traceId: envelope.traceId,
      ...alert,
    });
  }

  /** The Run of this fire time: the earlier attempt's, or a new one in a fresh Session. */
  private async startRun(schedule: Schedule, payload: RunPayload): Promise<Run> {
    const id = this.parts.payloads.runIdFor(payload);
    const existing = await this.deps.runs.findById(schedule.userId, id);
    if (existing) return existing;
    const session = await this.deps.sessions.create(schedule.userId, RUN_CHANNEL);
    const run: Run = {
      id,
      userId: schedule.userId,
      scheduleId: schedule.id,
      sessionId: session.id,
      fireTime: payload.fireTime,
      status: "running",
      error: null,
      startedAt: this.clock.now().toISOString(),
      finishedAt: null,
    };
    await this.deps.runs.insert(run);
    return run;
  }

  private async execute(
    schedule: Schedule,
    envelope: Envelope,
    parent: ITraceSpan,
    denied: Map<string, number>,
  ): Promise<Outcome> {
    const verdict = await this.deps.gates.input(schedule.prompt, envelope);
    // A Run has no Gate 1 span of its own; the verdict shows on the job's.
    parent.setAttribute(SPAN_ATTRIBUTE.gate1Verdict, verdict.action);
    if (verdict.action === "deny")
      return { content: "", redactions: [], stopReason: "no_result", deniedCountsByTool: denied };
    const { messages, skill } = await this.deps.context.build([], verdict.text, {
      envelope,
      parent,
    });
    const turn = await this.deps.sessions.appendUser(envelope.userId, envelope.sessionId, {
      content: verdict.text,
      redactions: verdict.redactions,
      traceId: envelope.traceId,
    });
    if (skill) await this.recordInjection(envelope, turn.id, skill);
    // "Skill wins", as in a chat Turn: the Grant narrows to the Skill's Tool ceiling and its ceiling picks the toolsets.
    const policy = skill
      ? {
          ...this.deps.policy,
          grant: this.deps.narrowToCeiling(this.deps.policy.grant, skill.toolCeiling),
        }
      : this.deps.policy;
    const batches: (readonly Redaction[])[] = [];
    const events = this.deps.gates.reply(
      this.deps.loop.run(
        envelope,
        messages,
        policy,
        this.deps.signal ?? new AbortController().signal,
        parent,
        skill ? SKILL_TOOLS : undefined,
      ),
      envelope,
      { parent, onRedactions: (redactions) => batches.push(redactions) },
    );
    let content = "";
    let stopReason: StopReason = "end";
    const recorder = createToolCallRecorder(this.deps.toolCalls, this.deps.clock, {
      envelope,
      messageId: turn.id,
      parentToolCallId: null,
    });
    for await (const event of events) {
      if (event.type === "delta") content += event.text;
      else if (event.type === "done") stopReason = event.stopReason;
      else {
        if (event.type === "tool_call" && event.verdict === "deny")
          denied.set(event.call.toolName, (denied.get(event.call.toolName) ?? 0) + 1);
        await recorder.record(event);
      }
    }
    return {
      content,
      redactions: mergeRedactions(batches),
      stopReason,
      deniedCountsByTool: denied,
    };
  }

  private async recordInjection(
    envelope: Envelope,
    turnId: string,
    skill: SkillMatch,
  ): Promise<void> {
    await this.deps.skillInjections.record({
      userId: envelope.userId,
      turnId,
      traceId: envelope.traceId,
      skillName: skill.name,
      version: skill.version,
      similarity: skill.similarity,
      injectedAt: this.clock.now().toISOString(),
    });
  }

  /**
   * Delivery, then the alert, then finishing the Run, in that order. A failure in any step leaves the
   * Run open so the retry redoes it: delivery skips what is already stored, and an alert is never
   * lost to a finished Run. The one repeat a retry can cause is an alert after a failed finish; the
   * last attempt has no retry, and `onAlerted` keeps it from alerting twice.
   */
  private async conclude(
    schedule: Schedule,
    run: Run,
    envelope: Envelope,
    conclusion: Conclusion,
    onAlerted: (conclusion: Conclusion) => void,
  ): Promise<void> {
    if (conclusion.reply)
      await this.parts.replies.deliver(schedule, run, envelope, conclusion.reply);
    if (conclusion.alert) {
      await this.alert(schedule, run, envelope, conclusion.alert);
      onAlerted(conclusion);
    }
    await this.finish(run, conclusion.status, conclusion.error);
  }

  private async finish(
    run: Run,
    status: Conclusion["status"],
    error: string | null,
  ): Promise<void> {
    await this.deps.runs.finish(run.userId, run.id, {
      status,
      error,
      finishedAt: this.clock.now().toISOString(),
    });
  }

  private async auditSkipped(
    payload: RunPayload,
    envelope: Envelope,
    reason: "deleted" | "paused",
  ): Promise<void> {
    await this.deps.audit.append({
      envelope: { ...envelope, userId: payload.userId },
      action: "run.skipped",
      payloadHash: await sha256Hex(JSON.stringify({ ...payload, reason })),
      occurredAt: this.clock.now().toISOString(),
    });
  }
}
