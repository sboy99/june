import { JuneError } from "../errors.ts";

interface Schema<Output> {
  safeParse(value: unknown): { success: true; data: Output } | { success: false };
}

/** The value parsed by its `contracts` schema, or a `validation` error with `message`. */
export function check<Output>(schema: Schema<Output>, value: unknown, message: string): Output {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new JuneError("validation", message);
  return parsed.data;
}

// The last one is a card number: 13 to 19 digits, spaced or dashed.
const SECRET =
  /(password|passcode|api[ _-]?key|token|secret|pin\b|\bsk-[a-z0-9]|ssn|card number|\b(?:\d[ -]?){12,18}\d\b)/i;

export const looksSecret = (text: string): boolean => SECRET.test(text);
