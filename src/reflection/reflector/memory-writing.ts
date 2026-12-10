import type { Envelope, Feedback, MemoryOp, MemoryOpResult, ReflectionDiff } from "@june/core";

import type { KeyedOp, ReflectorDeps } from "./types.ts";

const NEGATIVE_KINDS: ReadonlySet<Feedback["kind"]> = new Set([
  "thumbs_down",
  "correction",
  "re_ask",
  "abandon",
]);

const EMPTY_DIFF: ReflectionDiff = { added: [], superseded: [], forgotten: [] };

/** Writes a Reflection's ops through the writer (Gate 3) and moves rapport. */
export class ReflectionMemoryWriter {
  constructor(
    private readonly deps: {
      readonly memory: Pick<ReflectorDeps["memory"], "listOpsByTrace">;
      readonly writer: ReflectorDeps["writer"];
      readonly rapport?: ReflectorDeps["rapport"];
      readonly clock: ReflectorDeps["clock"];
    },
  ) {}

  /** Applies only the ops whose key has no `memory_ops` row, so a retry never duplicates. */
  public async write(
    ops: readonly KeyedOp[],
    userId: string,
    key: string,
    envelope: Envelope,
  ): Promise<ReflectionDiff> {
    const todo = await this.unapplied(ops, userId, key);
    if (todo.length === 0) return EMPTY_DIFF;
    return diffOf(todo, await this.deps.writer.apply(todo, envelope));
  }

  /**
   * Once per cycle: up by one step when the Window held Feedback and no more of it was negative than
   * positive, down when it went badly, and not at all when there was none. The write is atomic and
   * keyed by the cycle, so a retry after a partial failure skips it.
   */
  public async moveRapport(
    userId: string,
    cycleKey: string,
    feedback: readonly Feedback[],
  ): Promise<void> {
    const { rapport } = this.deps;
    if (!rapport || feedback.length === 0) return;
    const negative = feedback.filter((f) => NEGATIVE_KINDS.has(f.kind)).length;
    const positive = feedback.length - negative;
    const step = negative > positive ? -rapport.delta : rapport.delta;
    await rapport.affect.moveRapport(userId, step, cycleKey, this.deps.clock.now().toISOString());
  }

  private async unapplied(
    ops: readonly KeyedOp[],
    userId: string,
    key: string,
  ): Promise<readonly MemoryOp[]> {
    const done = new Set(
      (await this.deps.memory.listOpsByTrace(userId, key)).map((row) => row.opKey),
    );
    return ops.filter((op) => !done.has(op.key));
  }
}

/** Memory ids only: what each written or forgotten op created, replaced or removed. */
function diffOf(ops: readonly MemoryOp[], results: readonly MemoryOpResult[]): ReflectionDiff {
  const added: string[] = [];
  const superseded: string[] = [];
  const forgotten: string[] = [];
  ops.forEach((op, i) => {
    const result = results[i];
    if (result?.status === "written") {
      added.push(result.memory.id);
      if (op.op === "supersede") superseded.push(op.targetId);
    } else if (result?.status === "forgotten") {
      forgotten.push(result.memoryId);
    }
  });
  return { added, superseded, forgotten };
}
