import { canonicalJson, sha256Hex } from "@june/core";
import type {
  Envelope,
  ITraceSpan,
  MemoryOp,
  NewMemory,
  Provenance,
  ReflectionTag,
} from "@june/core";

import { turnRef } from "../reflection-agent.ts";
import type { ReflectionOutput, ReflectionProposal } from "../reflection-output.ts";
import type { KeyedOp, OpContext, ReflectionWindow, ReflectorDeps } from "./types.ts";

/** Asks the model to read the Window (its output arrives validated) and plans the Memory ops. */
export class ReflectionProposer {
  constructor(private readonly deps: Pick<ReflectorDeps, "agent">) {}

  public propose(
    window: ReflectionWindow,
    envelope: Envelope,
    span: ITraceSpan,
  ): Promise<ReflectionOutput> {
    const { turns, feedback, memories, userModel } = window;
    return this.deps.agent.reflect({ turns, feedback, memories, userModel }, envelope, span);
  }

  /** Each op carries a deterministic key, so a retry can tell which ops were already applied. */
  public async plan(output: ReflectionOutput, ctx: OpContext): Promise<readonly KeyedOp[]> {
    const memory = (p: ReflectionProposal, tag: ReflectionTag): NewMemory => ({
      kind: "semantic",
      content: p.content,
      importance: p.importance,
      confidence: p.confidence,
      provenance: this.provenance(p, tag, ctx),
    });
    const ops: MemoryOp[] = [
      ...output.facts.map((p): MemoryOp => ({ op: "add", memory: memory(p, "fact") })),
      ...output.lessons.map((p): MemoryOp => ({ op: "add", memory: memory(p, "lesson") })),
      ...(output.userModel
        ? [
            ctx.userModel
              ? ({
                  op: "supersede",
                  targetId: ctx.userModel.id,
                  memory: memory(output.userModel, "user_model"),
                } as const)
              : ({ op: "add", memory: memory(output.userModel, "user_model") } as const),
          ]
        : []),
      ...this.supersedes(output, ctx, memory),
    ];
    return Promise.all(ops.map(async (op) => ({ ...op, key: await opKey(ctx.key, op) })));
  }

  /**
   * A Correction proposal supersedes the Memory it names. It needs a Correction in the Window and a
   * target the model was shown; otherwise it is dropped and nothing is written.
   */
  private supersedes(
    output: ReflectionOutput,
    ctx: Pick<OpContext, "memories" | "hasCorrection">,
    memory: (p: ReflectionProposal, tag: ReflectionTag) => NewMemory,
  ): readonly MemoryOp[] {
    if (!ctx.hasCorrection) return [];
    return output.corrections.flatMap((c): MemoryOp[] => {
      const target = ctx.memories.find((_, i) => `m${i + 1}` === c.target);
      return target ? [{ op: "supersede", targetId: target.id, memory: memory(c, "fact") }] : [];
    });
  }

  /** Supporting refs `t1`... map to Turn ids; one the model was not shown is dropped, and none left is rejected by Gate 3. */
  private provenance(
    proposal: ReflectionProposal,
    tag: ReflectionTag,
    ctx: Pick<OpContext, "key" | "runId" | "turnIds">,
  ): Provenance {
    const supportingTurnIds = proposal.supportingTurns.flatMap((ref) => {
      const index = ctx.turnIds.findIndex((_, i) => turnRef(i) === ref);
      return index < 0 ? [] : [ctx.turnIds[index]!];
    });
    return {
      source: "reflection",
      turnId: null,
      traceId: ctx.key,
      reflectionRunId: ctx.runId,
      supportingTurnIds: [...new Set(supportingTurnIds)],
      reflectionTag: tag,
    };
  }
}

async function opKey(key: string, op: MemoryOp): Promise<string> {
  const content = op.op === "forget" ? null : op.memory.content;
  const targetId = op.op === "add" ? null : op.targetId;
  return `${key}:${await sha256Hex(canonicalJson({ op: op.op, targetId, content }))}`;
}
