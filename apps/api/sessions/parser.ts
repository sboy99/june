import { z } from "zod";

const sendMessageSchema = z.object({ content: z.string().min(1) });

export type ParsedSendMessage =
  | { readonly ok: true; readonly content: string }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /sessions/:id/messages`; no HTTP concerns. */
export function parseSendMessage(body: unknown): ParsedSendMessage {
  const parsed = sendMessageSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: "content must be a non-empty string" };
  return { ok: true, content: parsed.data.content };
}
