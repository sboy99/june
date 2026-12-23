import {
  type Approval,
  type ApprovalRequest,
  type ApprovalResponse,
  approvalRequestSchema,
  approvalResponseSchema,
  approvalSchema,
} from "@june/contracts/approvals";
import type { ApprovalId } from "@june/contracts/ids";
import type { ApprovalQuery } from "../client.ts";
import { JuneError } from "../errors.ts";
import { check } from "./check.ts";
import { createCollection } from "./collection.ts";
import type { SeedApproval } from "./seed.ts";

export interface OpenAsk {
  readonly sessionId: string;
  readonly turnId: string;
  readonly callId: string;
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** What approving does. */
  readonly apply: () => void;
}

interface Waiting {
  readonly turnId: string;
  readonly apply: () => void;
  readonly answer: (approved: boolean) => void;
}

export function createApprovals(
  seeds: readonly SeedApproval[],
  { now, nextId }: { readonly now: () => number; readonly nextId: (kind: string) => string },
) {
  const toApproval = (fields: Record<string, unknown>) =>
    check(approvalSchema, { createdAt: new Date(now()).toISOString(), ...fields }, "invalid ask");

  const approvals = createCollection<Approval>(
    seeds.map(({ args = {}, status = "pending", ...seed }) =>
      toApproval({ ...seed, args, status, callId: `${seed.id}-call` }),
    ),
    "approval",
  );
  let waiting: ReadonlyMap<string, Waiting> = new Map();

  const settle = (approval: Approval, approved: boolean) => {
    const held = waiting.get(approval.id);
    waiting = new Map([...waiting].filter(([id]) => id !== approval.id));
    approvals.replace({ ...approval, status: approved ? "approved" : "denied" });
    if (approved) held?.apply();
    held?.answer(approved);
  };

  return {
    /** Records an ask. `decision` resolves with whether it was approved. */
    open({ turnId, apply, ...ask }: OpenAsk) {
      const approval = toApproval({ ...ask, id: nextId("approval"), status: "pending" });
      approvals.add(approval);
      const { promise: decision, resolve: answer } = Promise.withResolvers<boolean>();
      waiting = new Map([...waiting, [approval.id, { turnId, apply, answer }]]);
      return { approvalId: approval.id, decision };
    },
    /** Denies what a Turn that has ended was still asking. */
    closeTurn(turnId: string): void {
      for (const [id, held] of waiting) {
        if (held.turnId === turnId) settle(approvals.get(id), false);
      }
    },
    client: {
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
    },
  };
}
