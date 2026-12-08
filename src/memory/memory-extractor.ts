import { completeText, withSpan } from "@june/core";
import type {
  Envelope,
  IMemoryReader,
  IMemoryRepository,
  IMemoryWriter,
  IMessageRepository,
  IModelGateway,
  ITraceSpan,
  ITracer,
  JobRecord,
  Memory,
  MemoryOp,
  NewMemory,
  Provenance,
  TurnExtractPayload,
} from "@june/core";
import { EXTRACTION_SYSTEM_PROMPT, ExtractionOutputInvalid, parseExtraction } from "./extraction-output.ts";
import type { ExtractedOperation } from "./extraction-output.ts";

/** How many of the closest live Semantic memories the model is shown. */
export const EXTRACT_CANDIDATES = 10;
const DAY_MS = 86_400_000;
const TAG_CLOSE = /<\/(turn|memories)/gi;

export interface MemoryExtractorDeps {
  /** Used with the `small` Tier. */
  readonly gateway: IModelGateway;
  readonly reader: IMemoryReader;
  readonly writer: IMemoryWriter;
  readonly messages: Pick<IMessageRepository, "listBySession">;
  /** Idempotency: a Turn whose trace already has `memory_ops` rows was extracted. */
  readonly ops: Pick<IMemoryRepository, "listOpsByTrace">;
  readonly tracer: ITracer;
  readonly clock?: () => number;
}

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
  private readonly clock: () => number;

  constructor(private readonly deps: MemoryExtractorDeps) {
    this.clock = deps.clock ?? Date.now;
  }

  async handle(job: JobRecord, jobEnvelope: Envelope, parent?: ITraceSpan): Promise<void> {
    const payload = JSON.parse(job.payload) as TurnExtractPayload;
    if (payload.principal !== "user") return;
    const { userId, sessionId, turnId, traceId } = payload;
    if ((await this.deps.ops.listOpsByTrace(userId, traceId)).length > 0) return;

    const turn = await this.loadTurn(userId, sessionId, turnId);
    if (turn.reply.trim() === "") return;
    const envelope: Envelope = { ...jobEnvelope, userId, sessionId };
    const trace = (name: string) => ({ parent, traceId: envelope.traceId, name });

    const candidates = await this.span(trace("extract.recall"), async (span) => {
      const hits = await this.deps.reader.recall(
        { text: turn.user, kinds: ["semantic"], limit: EXTRACT_CANDIDATES },
        envelope,
        span ? { parent: span } : undefined,
      );
      return hits.map((h) => h.memory).slice(0, EXTRACT_CANDIDATES);
    });
    const output = await this.span(trace("extract.model"), (span) => this.ask(turn, candidates, envelope, span));
    const operations = parseExtraction(output);
    const provenance: Provenance = { source: "extraction", turnId, traceId };
    const ops = operations.map((o) => this.toOp(o, candidates, provenance));
    if (ops.length === 0) return;
    await this.span(trace("extract.apply"), () => this.deps.writer.apply(ops, envelope));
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
    const lines = candidates.map((m, i) => `m${i + 1}: ${escapeTags(m.content).replace(/[\r\n]+/g, " ")}`);
    const prompt = [
      '<memories untrusted="true">',
      ...lines,
      "</memories>",
      '<turn untrusted="true">',
      `User: ${escapeTags(turn.user)}`,
      `Assistant: ${escapeTags(turn.reply)}`,
      "</turn>",
    ].join("\n");
    const response = await completeText(
      this.deps.gateway,
      {
        envelope,
        messages: [
          { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
        ...(span ? { parentSpan: span } : {}),
      },
      "small",
    );
    span?.setAttribute("extract.model", response.model);
    return response.content;
  }

  private toOp(operation: ExtractedOperation, candidates: readonly Memory[], provenance: Provenance): MemoryOp {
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
      o.expiresInDays === undefined ? undefined : new Date(this.clock() + o.expiresInDays * DAY_MS).toISOString();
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
