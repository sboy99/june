import { expect, test } from "bun:test";

import * as ids from "@june/contracts/ids";
import type { SessionId, TurnId } from "@june/contracts/ids";

import { checkSchema } from "./fixtures.ts";

for (const [name, schema] of Object.entries(ids)) checkSchema(name, schema, "id-1", "");

test("an id of one kind is not assignable to another", () => {
  const sessionId: SessionId = ids.sessionIdSchema.parse("s-1");
  // @ts-expect-error a SessionId is not a TurnId
  const turnId: TurnId = sessionId;
  // @ts-expect-error a plain string is not branded
  const plain: SessionId = "s-1";
  expect<string[]>([turnId, plain]).toEqual(["s-1", "s-1"]);
});
