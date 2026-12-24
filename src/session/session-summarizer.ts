import {
  completeText,
  fillPrompt,
  SPAN_ATTRIBUTE,
  truncateToTokens,
  turnsBetween,
} from "@june/core";
import type {
  Envelope,
  IClock,
  IGuard,
  IMessageRepository,
  IModelGateway,
  IPromptRegistry,
  ISessionSummaryRepository,
  ITraceSpan,
  JobRecord,
  Message,
  SessionSummarizePayload,
  SessionSummary,
} from "@june/core";

const TAG_CLOSE = /<\/\s*(turns|previous_summary)/gi;
const escapeTags = (text: string): string => text.replace(TAG_CLOSE, "&lt;/$1");

export interface SummarizerConfig {
  /** Cap on the summary (`JUNE_SUMMARY_TOKENS`). */
  readonly summaryTokens: number;
}

export interface SessionSummarizerDeps {
  /** Used with the `small` Tier. */
  readonly gateway: IModelGateway;
  /** Holds the `session-summary` prompt. */
  readonly prompts: IPromptRegistry;
  readonly messages: Pick<IMessageRepository, "listBySession">;
  readonly summaries: ISessionSummaryRepository;
  /** Gate 3: redacts secrets and PII from the summary before it is stored. */
  readonly gate: IGuard;
  readonly clock: IClock;
  readonly config: SummarizerConfig;
}

/**
 * Handles a `session.summarize` job (decision 4). It folds the previous Session summary and the
 * Turns after it, through the job's `throughTurnId`, into a new one with the small Tier, passes it
 * through Gate 3 and stores it. A retried or late job whose Turns the summary already covers finds
 * nothing to fold, so it neither calls the model nor moves the summary back.
 */
export class SessionSummarizer {
  constructor(private readonly deps: SessionSummarizerDeps) {}

  public async handle(job: JobRecord, jobEnvelope: Envelope, span?: ITraceSpan): Promise<void> {
    const { userId, sessionId, throughTurnId } = JSON.parse(job.payload) as SessionSummarizePayload;
    const previous = await this.deps.summaries.find(userId, sessionId);
    const messages = await this.deps.messages.listBySession(userId, sessionId);
    const turns = turnsBetween(messages, previous?.throughTurnId ?? null, throughTurnId);
    span?.setAttribute("session_summary.turns", turns.length);
    const last = turns.at(-1)?.[0];
    if (!last) return;

    const envelope: Envelope = { ...jobEnvelope, userId, sessionId };
    const draft = await this.summarize(previous?.content ?? null, turns, envelope, span);
    const content = await this.redact(draft, envelope, span);
    const summary: SessionSummary = {
      userId,
      sessionId,
      throughTurnId: last.id,
      content,
      updatedAt: this.deps.clock.now().toISOString(),
    };
    await this.deps.summaries.save(summary);
  }

  private async summarize(
    previous: string | null,
    turns: readonly Message[][],
    envelope: Envelope,
    span: ITraceSpan | undefined,
  ): Promise<string> {
    const { summaryTokens } = this.deps.config;
    const system = this.deps.prompts.get("session-summary");
    const response = await completeText(
      this.deps.gateway,
      {
        envelope,
        messages: [
          { role: "system", content: fillPrompt(system.text, { TOKENS: summaryTokens }) },
          { role: "user", content: summaryInput(previous, turns) },
        ],
        maxTokens: summaryTokens,
        promptVersionId: system.versionId,
        ...(span ? { parentSpan: span } : {}),
      },
      "small",
    );
    // A reply past the cap is cut to it, so the block always fits what the trigger reserved.
    const text = truncateToTokens(response.content.trim(), summaryTokens);
    if (text === "") throw new Error("Session summary: the model returned an empty summary.");
    return text;
  }

  /** Gate 3 over the summary: allowed as is, or redacted; anything else is not stored. */
  private async redact(content: string, envelope: Envelope, span?: ITraceSpan): Promise<string> {
    const verdict = await this.deps.gate.check({ gate: 3, envelope, content });
    span?.setAttribute(
      SPAN_ATTRIBUTE.gate3Verdict,
      verdict.action === "ask" ? "deny" : verdict.action,
    );
    if (verdict.action === "allow") return content;
    if (verdict.action === "redact") return verdict.content;
    throw new Error(`Session summary: Gate 3 returned ${verdict.action}.`);
  }
}

/** The previous summary and the dropped Turns as untrusted blocks, closing tags escaped. */
function summaryInput(previous: string | null, turns: readonly Message[][]): string {
  const lines = turns
    .flat()
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${escapeTags(m.content)}`);
  return [
    '<previous_summary untrusted="true">',
    escapeTags(previous ?? "(none)"),
    "</previous_summary>",
    '<turns untrusted="true">',
    ...lines,
    "</turns>",
  ].join("\n");
}
