import { approvalRequestSchema } from "@june/contracts/approvals";
import { approvalIdSchema } from "@june/contracts/ids";

/** What tells the other tabs of an answer at once: a `BroadcastChannel`, or a stand-in. */
export interface AskChannel {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

/** An answer June has taken. */
export const takenAnswerSchema = approvalRequestSchema.extend({ approvalId: approvalIdSchema });
