import { sendMessageRequestSchema } from "@june/contracts/threads";

// The api does not read `attachments` yet, so it must not reject a body over them.
const bodySchema = sendMessageRequestSchema.pick({ content: true });

export type ParsedSendMessage =
  { readonly ok: true; readonly content: string } | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /sessions/:id/messages`; no HTTP concerns. */
export function parseSendMessage(body: unknown): ParsedSendMessage {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: "content must be a non-empty string" };
  return { ok: true, content: parsed.data.content };
}
