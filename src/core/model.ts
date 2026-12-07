import type { Envelope } from "./envelope.ts";

export interface ModelMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
}

export interface ModelRequest {
  readonly envelope: Envelope;
  readonly messages: readonly ModelMessage[];
  readonly maxTokens?: number;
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

/** Router with fallback in front of the language models. */
export interface IModelGateway {
  complete(request: ModelRequest): Promise<ModelResponse>;
}
