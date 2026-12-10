import type { ThumbsKind } from "@june/feedback";
import { z } from "zod";

const feedbackSchema = z.object({
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  kind: z.enum(["thumbs_up", "thumbs_down"]),
});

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
  const parsed = feedbackSchema.safeParse(body);
  if (!parsed.success)
    return {
      ok: false,
      error: "sessionId, turnId and kind (thumbs_up or thumbs_down) are required",
    };
  return { ok: true, ...parsed.data };
}
