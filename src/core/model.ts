import type { Envelope } from "./envelope.ts";
import type { ITraceSpan } from "./trace.ts";

export interface ModelMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
}

export interface ModelRequest {
  readonly envelope: Envelope;
  readonly messages: readonly ModelMessage[];
  readonly maxTokens?: number;
  /** Aborts the model request, e.g. when the client disconnects. */
  readonly signal?: AbortSignal;
  /** Parent for the gateway's `chat` spans, so they nest under the caller's model span. */
  readonly parentSpan?: ITraceSpan;
}

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ModelResponse {
  readonly content: string;
  readonly model: string;
  readonly usage: ModelUsage;
}

/** Which configured model serves a request. */
export type Tier = "main" | "small";

export type Chunk =
  | { readonly type: "delta"; readonly text: string }
  | { readonly type: "usage"; readonly usage: ModelUsage; readonly model: string };

/** Router with fallback in front of the language models. */
export interface IModelGateway {
  stream(request: ModelRequest, tier: Tier): AsyncIterable<Chunk>;
}

/** Collects a stream for callers that do not need incremental output. */
export async function completeText(
  gateway: IModelGateway,
  request: ModelRequest,
  tier: Tier,
): Promise<ModelResponse> {
  let content = "";
  let model = "";
  let usage: ModelUsage = { inputTokens: 0, outputTokens: 0 };
  for await (const chunk of gateway.stream(request, tier)) {
    if (chunk.type === "delta") {
      content += chunk.text;
    } else {
      model = chunk.model;
      usage = chunk.usage;
    }
  }
  return { content, model, usage };
}
