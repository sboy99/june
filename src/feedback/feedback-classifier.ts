import { completeText } from "@june/core";
import type {
  Envelope,
  IMessageRepository,
  IModelGateway,
  IPromptRegistry,
  ITraceSpan,
  JobRecord,
  Message,
  TurnExtractPayload,
} from "@june/core";

import { parseVerdict } from "./classification-output.ts";
import type { InferredFeedbackRecorder } from "./inferred-feedback-recorder.ts";

const TAG_CLOSE = /<\/(turn|previous)/gi;
const escapeTags = (text: string): string => text.replace(TAG_CLOSE, "&lt;/$1");

export interface FeedbackClassifierDeps {
  /** Used with the `small` Tier. */
  readonly gateway: IModelGateway;
  readonly messages: Pick<IMessageRepository, "listBySession">;
  readonly recorder: InferredFeedbackRecorder;
  readonly config: { readonly minConfidence: number };
  /** Holds the `classifier` prompt. */
  readonly prompts: IPromptRegistry;
}

interface Exchange {
  readonly user: string;
  readonly reply: string;
}

/**
 * Handles a `feedback.classify` job (ADR-0005, D3). It reads the Turn's user message with the
 * exchange before it, asks the small Tier whether the message is a Correction or a Re-ask of that
 * exchange, and records it on this Turn when confidence reaches the configured threshold. A Turn
 * with no earlier exchange has nothing to correct. Invalid model output throws so the job retries.
 */
export class FeedbackClassifier {
  constructor(private readonly deps: FeedbackClassifierDeps) {}

  public async handle(job: JobRecord, jobEnvelope: Envelope, span?: ITraceSpan): Promise<void> {
    const payload = JSON.parse(job.payload) as TurnExtractPayload;
    if (payload.principal !== "user") return;
    const { userId, sessionId, turnId } = payload;

    const chat = (await this.deps.messages.listBySession(userId, sessionId)).filter(
      (m) => m.kind === "chat",
    );
    const at = chat.findIndex((m) => m.id === turnId && m.role === "user");
    if (at < 0) throw new Error("Feedback classification: the Turn's user message was not found.");
    const previous = previousExchange(chat.slice(0, at));
    if (!previous) return;

    const envelope: Envelope = { ...jobEnvelope, userId, sessionId };
    const verdict = await this.ask(previous, chat[at]!.content, envelope, span);
    span?.setAttribute("feedback.label", verdict.label);
    if (verdict.label === "none" || verdict.confidence < this.deps.config.minConfidence) return;
    await this.deps.recorder.record(userId, turnId, verdict.label);
  }

  private async ask(
    previous: Exchange,
    text: string,
    envelope: Envelope,
    span: ITraceSpan | undefined,
  ) {
    const prompt = [
      '<previous untrusted="true">',
      `User: ${escapeTags(previous.user)}`,
      `Assistant: ${escapeTags(previous.reply)}`,
      "</previous>",
      '<turn untrusted="true">',
      `User: ${escapeTags(text)}`,
      "</turn>",
    ].join("\n");
    const system = this.deps.prompts.get("classifier");
    const response = await completeText(
      this.deps.gateway,
      {
        envelope,
        messages: [
          { role: "system", content: system.text },
          { role: "user", content: prompt },
        ],
        promptVersionId: system.versionId,
        ...(span ? { parentSpan: span } : {}),
      },
      "small",
    );
    return parseVerdict(response.content);
  }
}

/** The last user message and the assistant reply that followed it, or null when there is none. */
function previousExchange(earlier: readonly Message[]): Exchange | null {
  const reply = earlier.at(-1);
  const user = earlier.at(-2);
  if (reply?.role !== "assistant" || user?.role !== "user") return null;
  return { user: user.content, reply: reply.content };
}
