import {
  type Approval,
  type ApprovalRequest,
  type ApprovalResponse,
  approvalRequestSchema,
  approvalResponseSchema,
  approvalSchema,
} from "@june/contracts/approvals";
import type { AskWords } from "@june/contracts/ask-words";
import type { ApprovalId } from "@june/contracts/ids";
import type { ApprovalQuery } from "../client.ts";
import { JuneError } from "../errors.ts";
import { check } from "./check.ts";
import { type Collection, createCollection } from "./collection.ts";
import type { SeedApproval } from "./seed.ts";

export interface OpenAsk {
  readonly sessionId: string;
  readonly turnId: string;
  readonly callId: string;
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly words: AskWords;
  /** What approving does. */
  readonly apply?: () => void;
}

interface Waiting {
  readonly turnId: string;
  readonly apply: (() => void) | undefined;
  readonly answer: (approved: boolean) => void;
  readonly fail: (error: JuneError) => void;
}

interface Deps {
  readonly now: () => number;
  readonly nextId: (kind: string) => string;
  readonly onChange?: (approval?: Approval) => void;
}

function toApproval(fields: Record<string, unknown>, now: number): Approval {
  const dated = { createdAt: new Date(now).toISOString(), ...fields };
  return check(approvalSchema, dated, "invalid ask");
}

/** The asks a Turn is waiting on, and how each gets its answer. */
function createWaiting(approvals: Collection<Approval>, { now, nextId }: Deps) {
  let waiting: ReadonlyMap<string, Waiting> = new Map();

  const settle = (approval: Approval, approved: boolean) => {
    const held = waiting.get(approval.id);
    waiting = new Map([...waiting].filter(([id]) => id !== approval.id));
    approvals.replace({ ...approval, status: approved ? "approved" : "denied" });
    try {
      if (approved) held?.apply?.();
    } catch (cause) {
      // The Turn must not be left waiting: it fails with the same error.
      const error = new JuneError("server", "the approved call failed", { cause });
      held?.fail(error);
      throw error;
    }
    held?.answer(approved);
  };

  return {
    settle,
    /** True while a Turn still waits for this ask's answer. */
    isPending: (approvalId: string): boolean => waiting.has(approvalId),
    /** Records an ask. `decision` resolves with whether it was approved. */
    open({ turnId, apply, words, ...ask }: OpenAsk) {
      const fields = { ...words, ...ask, id: nextId("approval"), status: "pending" };
      const approval = toApproval(fields, now());
      approvals.add(approval);
      const { promise: decision, resolve: answer, reject: fail } = Promise.withResolvers<boolean>();
      waiting = new Map([...waiting, [approval.id, { turnId, apply, answer, fail }]]);
      return { approvalId: approval.id, decision };
    },
    /** Denies what a Turn that has ended was still asking. */
    closeTurn(turnId: string): void {
      for (const [id, held] of waiting) {
        if (held.turnId === turnId) settle(approvals.get(id), false);
      }
    },
  };
}

function approvalsClient(
  approvals: Collection<Approval>,
  settle: (approval: Approval, approved: boolean) => void,
) {
  return {
    list: async ({ sessionId, status }: ApprovalQuery = {}): Promise<Approval[]> =>
      approvals
        .list()
        .filter((approval) => !sessionId || approval.sessionId === sessionId)
        .filter((approval) => !status || approval.status === status),
    decide: async (id: ApprovalId, request: ApprovalRequest): Promise<ApprovalResponse> => {
      const { decision, sessionId } = check(approvalRequestSchema, request, "invalid decision");
      const approval = approvals.get(id);
      if (approval.sessionId !== sessionId) {
        throw new JuneError("not_found", "approval not found");
      }
      if (approval.status !== "pending") {
        throw new JuneError("validation", "approval already answered", { status: 409 });
      }
      settle(approval, decision === "approve");
      return approvalResponseSchema.parse({
        approvalId: id,
        decision: decision === "approve" ? "approved" : "denied",
      });
    },
  };
}

export function createApprovals(seeds: readonly SeedApproval[], deps: Deps) {
  const approvals = createCollection<Approval>(
    seeds.map(({ args = {}, status = "pending", ...seed }) =>
      toApproval({ ...seed, args, status, callId: `${seed.id}-call` }, deps.now()),
    ),
    "approval",
    deps.onChange,
  );
  const { settle, open, closeTurn, isPending } = createWaiting(approvals, deps);
  return { open, closeTurn, isPending, client: approvalsClient(approvals, settle) };
}
