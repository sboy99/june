import { safeErrorText, sha256Hex } from "@june/core";
import type {
  Chunk,
  Envelope,
  IAuditLog,
  IModelGateway,
  ITraceSpan,
  Message,
  ModelMessage,
  ModelUsage,
  Redaction,
} from "@june/core";
import type { ContextBuilder } from "@june/context";
import { ModelProviderError } from "@june/gateway";
import type { ActiveSpan, Tracer } from "@june/obs";
import { SessionNotFound, type SessionManager } from "@june/session";
import { z } from "zod";

export type TurnErrorCode = "model_unavailable" | "gate4_blocked" | "internal";

/** Thrown by a reply guard (Gate 4) or any step to end the Turn with a chosen safe error. */
export class TurnFailure extends Error {
  constructor(
    readonly code: TurnErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TurnFailure";
  }
}

export type InputGateResult =
  | { readonly action: "allow"; readonly text: string; readonly redactions: readonly Redaction[] }
  | { readonly action: "deny"; readonly message: string };

/** What a reply guard needs from its Turn: the span to nest under and a sink for what it redacted. */
export interface ReplyTurn {
  readonly parent: ITraceSpan;
  onRedactions(redactions: readonly Redaction[]): void;
}

/**
 * Seams for the guardrails. `input` is Gate 1: runs before anything is stored.
 * `reply` is Gate 4: wraps the model stream before text reaches the client.
 */
export interface TurnGates {
  input(content: string, envelope: Envelope): Promise<InputGateResult>;
  reply(stream: AsyncIterable<Chunk>, envelope: Envelope, turn: ReplyTurn): AsyncIterable<Chunk>;
}

export type TurnEvent =
  | { readonly event: "meta"; readonly data: { sessionId: string; turnId: string; traceId: string } }
  | { readonly event: "delta"; readonly data: { text: string } }
  | { readonly event: "done"; readonly data: { model: string; usage: ModelUsage; partial: false } }
  | { readonly event: "error"; readonly data: { code: TurnErrorCode; message: string } };

export interface TurnDeps {
  readonly userId: string;
  readonly sessions: SessionManager;
  readonly gateway: IModelGateway;
  readonly context: ContextBuilder;
  readonly gates: TurnGates;
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
}

export type StartedTurn =
  | { readonly ok: false; readonly status: 400 | 404 | 422; readonly error: string }
  | { readonly ok: true; readonly events: AsyncGenerator<TurnEvent> };

const bodySchema = z.object({ content: z.string().min(1) });
const SAFE_MESSAGES: Record<TurnErrorCode, string> = {
  model_unavailable: "The model is unavailable right now.",
  gate4_blocked: "The reply was blocked by a safety check.",
  internal: "Something went wrong.",
};

/** Runs everything that can reject a request before a stream starts, then returns the event stream. */
export async function startTurn(
  deps: TurnDeps,
  sessionId: string,
  body: unknown,
  signal: AbortSignal,
): Promise<StartedTurn> {
  const root = deps.tracer.startSpan("turn");
  const envelope: Envelope = { userId: deps.userId, sessionId, traceId: root.traceId, principal: "user" };
  try {
    const prepared = await prepare(deps, envelope, root, body);
    if (!prepared.ok) {
      root.end();
      return prepared;
    }
    return { ok: true, events: stream(deps, envelope, root, prepared, signal) };
  } catch (error) {
    root.setError(safeErrorText(error));
    root.end();
    throw error;
  }
}

interface Prepared {
  readonly ok: true;
  readonly text: string;
  readonly redactions: readonly Redaction[];
  readonly history: readonly Message[];
}

async function prepare(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  body: unknown,
): Promise<Prepared | Extract<StartedTurn, { ok: false }>> {
  const history = await traced(deps, root, "session.load", () =>
    deps.sessions.history(envelope.userId, envelope.sessionId),
  ).catch((error: unknown) => (error instanceof SessionNotFound ? null : Promise.reject(error)));
  if (history === null) return { ok: false, status: 404, error: "session not found" };

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: "content must be a non-empty string" };

  const verdict = await traced(deps, root, "gate1", () => deps.gates.input(parsed.data.content, envelope));
  if (verdict.action === "deny") return { ok: false, status: 422, error: verdict.message };
  return { ok: true, text: verdict.text, redactions: verdict.redactions, history };
}

/** What the Turn has produced so far; filled in as the model streams so a cut-short reply can still be stored. */
interface ReplyDraft {
  content: string;
  model: string;
  usage: ModelUsage;
  completed: boolean;
  failure: TurnFailure | undefined;
  readonly redactionBatches: (readonly Redaction[])[];
}

async function* stream(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  prepared: Prepared,
  signal: AbortSignal,
): AsyncGenerator<TurnEvent> {
  const draft: ReplyDraft = {
    content: "",
    model: "",
    usage: { inputTokens: 0, outputTokens: 0 },
    completed: false,
    failure: undefined,
    redactionBatches: [],
  };
  let turnId = "";
  try {
    const messages = await traced(deps, root, "context.build", async () =>
      deps.context.build(prepared.history, prepared.text),
    );
    const userMessage = await deps.sessions.appendUser(envelope.userId, envelope.sessionId, {
      content: prepared.text,
      redactions: prepared.redactions,
      traceId: envelope.traceId,
    });
    turnId = userMessage.id;
    yield { event: "meta", data: { sessionId: envelope.sessionId, turnId, traceId: envelope.traceId } };
    yield* streamModel(deps, envelope, root, messages, signal, draft);
  } catch (error) {
    draft.failure = toFailure(error);
    root.setError(draft.failure.code);
  } finally {
    if (turnId) {
      await finish(deps, envelope, root, {
        content: draft.content,
        redactions: mergeRedactions(draft.redactionBatches),
        partial: !draft.completed,
      });
    } else {
      root.end();
    }
  }
  if (draft.failure) {
    yield { event: "error", data: { code: draft.failure.code, message: SAFE_MESSAGES[draft.failure.code] } };
  } else if (draft.completed) {
    yield { event: "done", data: { model: draft.model, usage: draft.usage, partial: false } };
  }
}

/** Streams the model reply through Gate 4 as `delta` events, recording progress in `draft`. */
async function* streamModel(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  messages: readonly ModelMessage[],
  signal: AbortSignal,
  draft: ReplyDraft,
): AsyncGenerator<TurnEvent> {
  const modelSpan = deps.tracer.startSpan("model.stream", { parent: root });
  try {
    const modelChunks = deps.gateway.stream({ envelope, messages, signal, parentSpan: modelSpan }, "main");
    const chunks = deps.gates.reply(modelChunks, envelope, {
      parent: root,
      onRedactions: (redactions) => draft.redactionBatches.push(redactions),
    });
    for await (const chunk of chunks) {
      if (signal.aborted) break;
      if (chunk.type === "usage") {
        draft.model = chunk.model;
        draft.usage = chunk.usage;
        continue;
      }
      draft.content += chunk.text;
      yield { event: "delta", data: { text: chunk.text } };
    }
    draft.completed = !signal.aborted;
  } catch (error) {
    modelSpan.setError(safeErrorText(error));
    throw error;
  } finally {
    modelSpan.end();
  }
}

/** Sums redaction counts per kind across batches. */
function mergeRedactions(batches: readonly (readonly Redaction[])[]): readonly Redaction[] {
  const counts = new Map<string, number>();
  for (const { kind, count } of batches.flat()) counts.set(kind, (counts.get(kind) ?? 0) + count);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

async function finish(
  deps: TurnDeps,
  envelope: Envelope,
  root: ActiveSpan,
  reply: { content: string; redactions: readonly Redaction[]; partial: boolean },
): Promise<void> {
  try {
    await deps.sessions.appendAssistant(envelope.userId, envelope.sessionId, {
      ...reply,
      traceId: envelope.traceId,
    });
    if (reply.partial) {
      await deps.audit.append({
        envelope,
        action: "turn.aborted",
        payloadHash: await sha256Hex(reply.content),
        occurredAt: new Date().toISOString(),
      });
    }
  } finally {
    root.end();
  }
}

function toFailure(error: unknown): TurnFailure {
  if (error instanceof TurnFailure) return error;
  if (error instanceof ModelProviderError) return new TurnFailure("model_unavailable", error.message);
  return new TurnFailure("internal", "internal error");
}

async function traced<T>(deps: TurnDeps, root: ActiveSpan, name: string, run: () => Promise<T>): Promise<T> {
  const span = deps.tracer.startSpan(name, { parent: root });
  try {
    return await run();
  } catch (error) {
    span.setError(safeErrorText(error));
    throw error;
  } finally {
    span.end();
  }
}
