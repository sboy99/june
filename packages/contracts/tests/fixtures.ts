import { expect, test } from "bun:test";

import type { ZodType } from "zod";

/** One fixture each way per schema: `valid` comes back unchanged, `invalid` is refused. */
export function checkSchema(name: string, schema: ZodType, valid: unknown, invalid: unknown): void {
  test(`${name} accepts a valid fixture`, () => {
    expect(schema.parse(valid)).toEqual(valid);
  });

  test(`${name} rejects an invalid fixture`, () => {
    expect(schema.safeParse(invalid).success).toBe(false);
  });
}
