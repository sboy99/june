import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  sendMessageRequestSchema,
} from "@june/contracts/threads";
import type { SessionPosition } from "@june/core";
import { z } from "zod";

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

export type ParsedLimit =
  { readonly ok: true; readonly limit: number } | { readonly ok: false; readonly error: string };

/** Validates `?limit=`: a positive integer, 50 when absent, never more than 100. */
export function parseLimit(limit: string | undefined): ParsedLimit {
  if (limit === undefined) return { ok: true, limit: DEFAULT_PAGE_SIZE };
  if (!/^[1-9]\d*$/.test(limit)) return { ok: false, error: "limit must be a positive integer" };
  return { ok: true, limit: Math.min(Number(limit), MAX_PAGE_SIZE) };
}

export type ParsedEventId =
  { readonly ok: true; readonly id: number } | { readonly ok: false; readonly error: string };

/** Validates `Last-Event-ID`: the id of the last event the client saw, 0 when absent. */
export function parseLastEventId(header: string | undefined): ParsedEventId {
  if (header === undefined) return { ok: true, id: 0 };
  if (!/^\d+$/.test(header)) return { ok: false, error: "Last-Event-ID must be a whole number" };
  return { ok: true, id: Number(header) };
}

const positionSchema = z.tuple([z.iso.datetime(), z.string().min(1)]);

/** The Session list's cursor: the position of a page's last Session, opaque to clients. */
export const encodeSessionCursor = ({ lastActivityAt, id }: SessionPosition): string =>
  Buffer.from(JSON.stringify([lastActivityAt, id])).toString("base64url");

/** Null when the cursor is not one `encodeSessionCursor` made. */
export function parseSessionCursor(cursor: string): SessionPosition | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = positionSchema.safeParse(decoded);
  return parsed.success ? { lastActivityAt: parsed.data[0], id: parsed.data[1] } : null;
}
