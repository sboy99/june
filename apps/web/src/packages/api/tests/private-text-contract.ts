import { afterEach, describe, expect, test } from "vitest";
import type { JuneClient } from "../client.ts";

const PLAIN = "Remind me to reset my password.";
const AWS_KEY = "Rotate AKIAABCDEFGHIJKLMNOP today.";
const refused = { kind: "validation", status: 422 };

/** What both adapters take and refuse as private text, in Schedules and Memory. */
export function describePrivateTextContract(client: () => JuneClient): void {
  describe("private text", () => {
    afterEach(async () => {
      for (const { id } of await client().schedules.list()) await client().schedules.delete(id);
    });

    test("takes the plain word password, and refuses an AWS access key", async () => {
      const schedule = (prompt: string) => client().schedules.create({ cron: "0 7 1 1 *", prompt });
      const memory = (content: string) => client().memory.create({ kind: "semantic", content });

      const stored = await schedule(PLAIN);
      const taught = await memory(PLAIN);

      expect([stored.prompt, taught.content]).toEqual([PLAIN, PLAIN]);
      await expect(schedule(AWS_KEY)).rejects.toMatchObject(refused);
      await expect(memory(AWS_KEY)).rejects.toMatchObject(refused);
      expect(await client().schedules.list()).toEqual([stored]);
      await client().memory.forget(taught.id);
    });
  });
}
