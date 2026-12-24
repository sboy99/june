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
