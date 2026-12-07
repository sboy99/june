import { estimateTokens, type Chunk, type ModelRequest, type ModelUsage } from "../core/index.ts";
import { errorForStatus, ModelProviderError } from "./model-provider-error.ts";
import { parseSseData } from "./sse-parser.ts";

export interface OpenAiCompatOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
}

interface StreamPayload {
  readonly choices?: readonly { readonly delta?: { readonly content?: string | null } }[];
  readonly usage?: { readonly prompt_tokens?: number; readonly completion_tokens?: number } | null;
}

const DONE_MARKER = "[DONE]";

/** Streams chat completions from any OpenAI-compatible server over plain fetch. */
export class OpenAiCompatProvider {
  private readonly doFetch: typeof fetch;

  constructor(private readonly options: OpenAiCompatOptions) {
    this.doFetch = options.fetch ?? fetch;
  }

  async *stream(request: ModelRequest, model: string): AsyncGenerator<Chunk> {
    const body = await this.open(request, model);
    let output = "";
    let usage: ModelUsage | undefined;
    try {
      for await (const data of parseSseData(body)) {
        if (data === DONE_MARKER) break;
        const payload = parsePayload(data);
        const text = payload.choices?.[0]?.delta?.content;
        if (text) {
          output += text;
          yield { type: "delta", text };
        }
        if (payload.usage) {
          usage = {
            inputTokens: payload.usage.prompt_tokens ?? 0,
            outputTokens: payload.usage.completion_tokens ?? 0,
          };
        }
      }
    } catch (error) {
      if (error instanceof ModelProviderError) throw error;
      throw new ModelProviderError("Model provider stream was interrupted");
    }
    const inputText = request.messages.map((m) => m.content).join("");
    yield {
      type: "usage",
      model,
      usage: usage ?? { inputTokens: estimateTokens(inputText), outputTokens: estimateTokens(output) },
    };
  }

  private async open(request: ModelRequest, model: string): Promise<ReadableStream<Uint8Array>> {
    let response: Response;
    try {
      response = await this.doFetch(`${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        ...(request.signal === undefined ? {} : { signal: request.signal }),
        headers: { "content-type": "application/json", authorization: `Bearer ${this.options.apiKey}` },
        body: JSON.stringify({
          model,
          stream: true,
          stream_options: { include_usage: true },
          messages: request.messages,
          ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
        }),
      });
    } catch {
      throw new ModelProviderError("Model provider could not be reached");
    }
    if (!response.ok) throw errorForStatus(response.status);
    if (!response.body) throw new ModelProviderError("Model provider sent an empty response");
    return response.body;
  }
}

function parsePayload(data: string): StreamPayload {
  try {
    return JSON.parse(data) as StreamPayload;
  } catch {
    throw new ModelProviderError("Model provider sent an unreadable chunk");
  }
}
