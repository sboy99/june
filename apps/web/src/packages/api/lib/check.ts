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

const SECRET = /(password|passcode|api[ _-]?key|token|secret|pin\b|sk-[a-z0-9]|ssn|card number)/i;

export const looksSecret = (text: string): boolean => SECRET.test(text);
