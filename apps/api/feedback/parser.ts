import { feedbackRequestSchema } from "@june/contracts/threads";
import type { ThumbsKind } from "@june/feedback";

export type ParsedFeedback =
  | {
      readonly ok: true;
      readonly sessionId: string;
      readonly turnId: string;
      readonly kind: ThumbsKind;
    }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /feedback`; no HTTP concerns. */
export function parseFeedback(body: unknown): ParsedFeedback {
  const parsed = feedbackRequestSchema.safeParse(body);
  if (!parsed.success)
    return {
      ok: false,
      error: "sessionId, turnId and kind (thumbs_up or thumbs_down) are required",
    };
  return { ok: true, ...parsed.data };
}
