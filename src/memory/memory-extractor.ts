import {
  canonicalJson,
  completeText,
  DAY_MS,
  fillPrompt,
  isoAt,
  sha256Hex,
  SPAN_NAME,
  withSpan,
} from "@june/core";
import type {
  Envelope,
  IClock,
  IMemoryReader,
  IMemoryRepository,
  IMemoryWriter,
  IMessageRepository,
  IModelGateway,
  IPromptRegistry,
  ITracer,
  ITraceSpan,
  JobRecord,
  Memory,
  MemoryOp,
  NewMemory,
  Provenance,
  TurnExtractPayload,
} from "@june/core";

import {
  ExtractionOutputInvalid,
  MAX_EXTRACT_OPERATIONS,
  parseExtraction,
} from "./extraction-output.ts";
import type { ExtractedOperation } from "./extraction-output.ts";

/** How many of the closest live Semantic memories the model is shown. */
export const EXTRACT_CANDIDATES = 10;
const TAG_CLOSE = /<\/(turn|memories)/gi;

export interface MemoryExtractorDeps {
  /** Used with the `small` Tier. */
  readonly gateway: IModelGateway;
  readonly reader: IMemoryReader;
  readonly writer: IMemoryWriter;
  readonly messages: Pick<IMessageRepository, "listBySession">;
  /** Idempotency: an operation whose key already has a `memory_ops` row under the Turn's trace was applied. */
  readonly ops: Pick<IMemoryRepository, "listOpsByTrace">;
  readonly tracer: ITracer;
  readonly clock: IClock;
  /** Holds the `extractor` prompt. */
  readonly prompts: IPromptRegistry;
}

type KeyedOp = MemoryOp & { readonly key: string };

interface TurnText {
  readonly user: string;
  readonly reply: string;
}

const escapeTags = (text: string): string => text.replace(TAG_CLOSE, "&lt;/$1");

/**
 * Handles a `memory.extract` job (ADR-0005, D6). It reads only the stored user message and reply of
 * the Turn, never tool results, shows the small Tier the closest live Semantic memories under short
 * refs, validates the JSON it returns and hands the operations to the writer. Invalid output throws,
 * so the job is retried and nothing is written.
 */
export class MemoryExtractor {
  private readonly clock: IClock;

  constructor(private readonly deps: MemoryExtractorDeps) {
    this.clock = deps.clock;
  }

  public async handle(job: JobRecord, jobEnvelope: Envelope, parent?: ITraceSpan): Promise<void> {
    const payload = JSON.parse(job.payload) as TurnExtractPayload;
    if (payload.principal !== "user") return;
    const { userId, sessionId, turnId, traceId } = payload;

    const turn = await this.loadTurn(userId, sessionId, turnId);
    if (turn.reply.trim() === "") return;
    const envelope: Envelope = { ...jobEnvelope, userId, sessionId };
    const trace = (name: string) => ({ parent, traceId: envelope.traceId, name });

    const candidates = await this.span(trace("extract.recall"), async (span) => {
      const hits = await this.deps.reader.recall(
        { text: turn.user, kinds: ["semantic"], limit: EXTRACT_CANDIDATES },
        envelope,
        { order: "relevance", ...(span ? { parent: span } : {}) },
      );
      return hits.map((h) => h.memory).slice(0, EXTRACT_CANDIDATES);
    });
    const output = await this.span(trace("extract.model"), (span) =>
      this.ask(turn, candidates, envelope, span),
    );
    const operations = parseExtraction(output);
    const provenance: Provenance = { source: "extraction", turnId, traceId };
    const keyed = await Promise.all(
      operations.map((o) => this.keyed(this.toOp(o, candidates, provenance), traceId)),
    );
    const ops = await this.unapplied(keyed, userId, traceId);
    if (ops.length === 0) return;
    await this.span(trace(SPAN_NAME.extractApply), (span) =>
      this.deps.writer.apply(ops, envelope, span),
    );
  }

  /** Ops without a `memory_ops` row for their key, once each; a retry after a crash completes the remainder. */
  private async unapplied(
    ops: readonly KeyedOp[],
    userId: string,
    traceId: string,
  ): Promise<readonly MemoryOp[]> {
    const done = new Set(
      (await this.deps.ops.listOpsByTrace(userId, traceId)).map((row) => row.opKey),
    );
    return [...new Map(ops.map((op) => [op.key, op] as const)).values()].filter(
      (op) => !done.has(op.key),
    );
  }

  /** The key is the trace plus a hash of the op, so the same op of the same Turn always has the same key. */
  private async keyed(op: MemoryOp, traceId: string): Promise<KeyedOp> {
    const content = op.op === "forget" ? null : op.memory.content;
    const targetId = op.op === "add" ? null : op.targetId;
    return {
      ...op,
      key: `${traceId}:${await sha256Hex(canonicalJson({ op: op.op, targetId, content }))}`,
    };
  }

  private async loadTurn(userId: string, sessionId: string, turnId: string): Promise<TurnText> {
    const all = await this.deps.messages.listBySession(userId, sessionId);
    const at = all.findIndex((m) => m.id === turnId && m.role === "user");
    if (at < 0) throw new Error("Extraction: the Turn's user message was not found.");
    const next = all[at + 1];
    return { user: all[at]!.content, reply: next?.role === "assistant" ? next.content : "" };
  }

  private async ask(
    turn: TurnText,
    candidates: readonly Memory[],
    envelope: Envelope,
    span: ITraceSpan | undefined,
  ): Promise<string> {
    const lines = candidates.map(
      (m, i) => `m${i + 1}: ${escapeTags(m.content).replace(/[\r\n]+/g, " ")}`,
    );
    const prompt = [
      '<memories untrusted="true">',
      ...lines,
      "</memories>",
      '<turn untrusted="true">',
      `User: ${escapeTags(turn.user)}`,
      `Assistant: ${escapeTags(turn.reply)}`,
      "</turn>",
    ].join("\n");
    const system = this.deps.prompts.get("extractor");
    const response = await completeText(
      this.deps.gateway,
      {
        envelope,
        messages: [
          { role: "system", content: fillPrompt(system.text, { MAX_EXTRACT_OPERATIONS }) },
          { role: "user", content: prompt },
        ],
        promptVersionId: system.versionId,
        ...(span ? { parentSpan: span } : {}),
      },
      "small",
    );
    span?.setAttribute("extract.model", response.model);
    return response.content;
  }

  private toOp(
    operation: ExtractedOperation,
    candidates: readonly Memory[],
    provenance: Provenance,
  ): MemoryOp {
    if (operation.op === "add") return { op: "add", memory: this.newMemory(operation, provenance) };
    const targetId = refToId(operation.ref, candidates);
    if (operation.op === "forget") return { op: "forget", targetId, provenance };
    return { op: "supersede", targetId, memory: this.newMemory(operation, provenance) };
  }

  private newMemory(
    o: Extract<ExtractedOperation, { content: string }>,
    provenance: Provenance,
  ): NewMemory {
    const expiresAt =
      o.expiresInDays === undefined
        ? undefined
        : isoAt(this.clock.now().getTime() + o.expiresInDays * DAY_MS);
    return {
      kind: o.kind,
      content: o.content,
      importance: o.importance,
      confidence: o.confidence,
      provenance,
      ...(expiresAt ? { expiresAt } : {}),
    };
  }

  private span<T>(
    { parent, traceId, name }: { parent: ITraceSpan | undefined; traceId: string; name: string },
    run: (span: ITraceSpan) => Promise<T>,
  ): Promise<T> {
    return withSpan(this.deps.tracer, name, { traceId, ...(parent ? { parent } : {}) }, run);
  }
}

/** `m1` to `m10` map back to the candidate ids; anything else was not shown to the model. */
function refToId(ref: string, candidates: readonly Memory[]): string {
  const match = /^m([1-9]\d*)$/.exec(ref);
  const candidate = match ? candidates[Number(match[1]) - 1] : undefined;
  if (!candidate) throw new ExtractionOutputInvalid("unknown memory ref");
  return candidate.id;
}
