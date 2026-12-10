import { expect, test } from "bun:test";

import type { Memory, Message, ReflectionPayload } from "@june/core";

import { ReflectionInputs } from "./inputs.ts";

const msg = (id: string, role: Message["role"], s: number): Message => ({
  id,
  sessionId: "s",
  userId: "local",
  role,
  kind: "chat",
  content: id,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString(),
});
const mem = (id: string, extra: Partial<Memory> = {}): Memory =>
  ({ id, supersededBy: null, provenance: { source: "user" }, ...extra }) as Memory;

const payload = {
  userId: "local",
  turnIds: ["u1"],
  inputMemoryIds: ["m1", "m2", "gone", "old"],
  since: null,
} as unknown as ReflectionPayload;

test("gathers the Window, its Feedback, live Memories and the user model", async () => {
  const store = [
    mem("m1"),
    mem("m2", { provenance: { reflectionTag: "user_model" } as never }),
    mem("old", { supersededBy: "m1" }),
  ];
  const inputs = new ReflectionInputs({
    messages: {
      listChatSince: async () => [
        msg("u1", "user", 0),
        msg("a1", "assistant", 1),
        msg("u2", "user", 2),
      ],
    } as never,
    feedback: {
      listSince: async () =>
        [
          { turnId: "u1", kind: "thumbs_up" },
          { turnId: "zz", kind: "abandon" },
        ] as never,
    },
    memory: {
      findById: async (_u, id) => store.find((m) => m.id === id) ?? null,
      listOpsByTrace: async () => [],
    },
  });

  const window = await inputs.gather(payload);

  expect(window.turns.map((t) => t.user.id)).toEqual(["u1"]);
  expect(window.feedback.map((f) => f.turnId)).toEqual(["u1"]);
  expect(window.memories.map((m) => m.id)).toEqual(["m1"]);
  expect(window.userModel?.id).toBe("m2");
});
