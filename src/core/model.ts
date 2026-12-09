import type { Envelope } from "./envelope.ts";
import type { ToolArgs, ToolCall, ToolSpec } from "./tool.ts";
import type { ITraceSpan } from "./trace.ts";

export type ModelMessage =
  | { readonly role: "system"; readonly content: string }
  | { readonly role: "user"; readonly content: string }
  | {
      readonly role: "assistant";
      readonly content: string;
      /** Tool calls the model made in this Step. */
      readonly toolCalls?: readonly ToolCall[];
    }
  | { readonly role: "tool"; readonly callId: string; readonly content: string };

export interface ModelRequest {
  readonly envelope: Envelope;
  readonly messages: readonly ModelMessage[];
  readonly maxTokens?: number;
  /** Tools the model may call. Omitted means a plain text request. */
  readonly tools?: readonly ToolSpec[];
  /** Aborts the model request, e.g. when the client disconnects. */
  readonly signal?: AbortSignal;
  /** Parent for the gateway's `chat` spans, so they nest under the caller's model span. */
  readonly parentSpan?: ITraceSpan;
  /** Version id of the registry prompt behind this request; the gateway puts it on its `chat` span. */
  readonly promptVersionId?: string;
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
  /** The model has begun reasoning. Sent once per stream and carries no text: the reasoning itself is never shown. */
  | { readonly type: "thinking" }
  /** A whole tool call, emitted after the provider has accumulated its argument deltas. */
  | {
      readonly type: "tool_call";
      readonly callId: string;
      readonly toolName: string;
      readonly args: ToolArgs;
      /** Set when the model's argument JSON was invalid; `args` is then empty and the Loop returns this as a failed result. */
      readonly argsError?: string;
    }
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
    } else if (chunk.type === "usage") {
      model = chunk.model;
      usage = chunk.usage;
    }
  }
  return { content, model, usage };
}
