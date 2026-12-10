import type {
  Feedback,
  IAffectRepository,
  IClock,
  IFeedbackRepository,
  IIdGenerator,
  ILeaseLock,
  IMemoryRepository,
  IMemoryWriter,
  IMessageLog,
  IReflectionRunRepository,
  ITracer,
  Memory,
  MemoryOp,
} from "@june/core";

import type { ReflectionAgent } from "../reflection-agent.ts";
import type { FinishedTurn } from "../reflection-trigger.ts";

export interface ReflectorDeps {
  /** Reads a Window and proposes the changes (its gateway's `small` Tier). */
  readonly agent: Pick<ReflectionAgent, "reflect">;
  readonly messages: IMessageLog;
  readonly feedback: Pick<IFeedbackRepository, "listSince">;
  /** `listOpsByTrace` is the retry idempotency: an op whose key already has a row was applied. */
  readonly memory: Pick<IMemoryRepository, "findById" | "listOpsByTrace">;
  /** Every write passes Gate 3 there. */
  readonly writer: IMemoryWriter;
  readonly runs: IReflectionRunRepository;
  readonly lock: ILeaseLock;
  readonly tracer: ITracer;
  /** Moves rapport once per cycle. Without it Reflection leaves Affect alone. */
  readonly rapport?: RapportDeps;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface RapportDeps {
  /** One atomic write per cycle: mood decays on read, so Reflection must not rewrite the row. */
  readonly affect: Pick<IAffectRepository, "moveRapport">;
  /** How far one cycle moves rapport (0..1). */
  readonly delta: number;
}

/** What one Reflection shows the model: the Window, its Feedback and the live input Memories. */
export interface ReflectionWindow {
  readonly turns: readonly FinishedTurn[];
  readonly feedback: readonly Feedback[];
  /** The Memories shown to the model as `m1`, `m2`, ... (the user model is not among them). */
  readonly memories: readonly Memory[];
  readonly userModel: Memory | null;
}

/** What `ReflectionProposer.plan` needs to turn a Reflection output into ops. */
export interface OpContext {
  readonly key: string;
  readonly runId: string;
  readonly turnIds: readonly string[];
  readonly userModel: Memory | null;
  readonly memories: readonly Memory[];
  readonly hasCorrection: boolean;
}

export type KeyedOp = MemoryOp & { readonly key: string };
