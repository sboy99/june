import {
  type Chunk,
  estimateTokens,
  type ModelMessage,
  type ModelRequest,
  type ModelUsage,
  type ToolSpec,
} from "../core/index.ts";
import { errorForStatus, ModelProviderError } from "./model-provider-error.ts";
import { parseSseData } from "./sse-parser.ts";
import { ToolCallAssembler, type ToolCallDelta } from "./tool-call-assembler.ts";
import { fromWireToolName, toWireToolName } from "./wire-tool-name.ts";

export interface OpenAiCompatOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
}

interface StreamPayload {
  readonly choices?: readonly {
    readonly delta?: {
      readonly content?: string | null;
      readonly reasoning_content?: string | null;
      readonly tool_calls?: readonly ToolCallDelta[];
    };
  }[];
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
    let thinking = false;
    const toolCalls = new ToolCallAssembler();
    try {
      for await (const data of parseSseData(body)) {
        if (data === DONE_MARKER) break;
        const payload = parsePayload(data);
        const text = payload.choices?.[0]?.delta?.content;
        const toolDeltas = payload.choices?.[0]?.delta?.tool_calls;
        if (toolDeltas) toolCalls.add(toolDeltas);
        if (!thinking && payload.choices?.[0]?.delta?.reasoning_content) {
          thinking = true;
          yield { type: "thinking" };
        }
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
    for (const call of toolCalls.finish())
      yield { ...call, toolName: fromWireToolName(call.toolName) };
    const inputText = request.messages.map((m) => m.content).join("");
    yield {
      type: "usage",
      model,
      usage: usage ?? {
        inputTokens: estimateTokens(inputText),
        outputTokens: estimateTokens(output),
      },
    };
  }

  private async open(request: ModelRequest, model: string): Promise<ReadableStream<Uint8Array>> {
    let response: Response;
    try {
      response = await this.doFetch(
        `${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`,
        {
          method: "POST",
          ...(request.signal === undefined ? {} : { signal: request.signal }),
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.options.apiKey}`,
          },
          body: JSON.stringify({
            model,
            stream: true,
            stream_options: { include_usage: true },
            messages: request.messages.map(toWireMessage),
            ...(request.tools === undefined || request.tools.length === 0
              ? {}
              : { tools: request.tools.map(toWireTool) }),
            ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
          }),
        },
      );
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

function toWireTool(tool: ToolSpec) {
  return {
    type: "function",
    function: {
      name: toWireToolName(tool.name),
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

function toWireMessage(message: ModelMessage) {
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.callId, content: message.content };
  }
  if (
    message.role === "assistant" &&
    message.toolCalls !== undefined &&
    message.toolCalls.length > 0
  ) {
    return {
      role: "assistant",
      content: message.content,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.callId,
        type: "function",
        function: { name: toWireToolName(call.toolName), arguments: JSON.stringify(call.args) },
      })),
    };
  }
  return message;
}
