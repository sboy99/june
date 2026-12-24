import {
  forgetAllResponseSchema,
  memoryCreateRequestSchema,
  memoryListQuerySchema,
  memoryListSchema,
  memorySchema,
  memorySupersedeRequestSchema,
} from "@june/contracts/memory";

import { checkSchema } from "./fixtures.ts";

const memory = {
  id: "m-1",
  kind: "semantic",
  content: "mara has a bad ankle",
  importance: 0.7,
  createdAt: "2026-12-24T10:00:00.000Z",
  expiresAt: null,
};

checkSchema("memory", memorySchema, memory, { ...memory, importance: 1.5 });
checkSchema("memoryList", memoryListSchema, [memory], [{ ...memory, kind: "procedural" }]);
checkSchema("memoryListQuery", memoryListQuerySchema, { kind: "episodic" }, { kind: "all" });
checkSchema(
  "forgetAllResponse",
  forgetAllResponseSchema,
  { memoriesRemoved: 2, feedbackRemoved: 0, affectRemoved: true, skillsForgetQueued: true },
  { memoriesRemoved: -1, feedbackRemoved: 0, affectRemoved: true, skillsForgetQueued: true },
);

checkSchema(
  "memoryCreateRequest",
  memoryCreateRequestSchema,
  { kind: "semantic", content: "tap works" },
  { kind: "semantic", content: "" },
);

checkSchema(
  "memorySupersedeRequest",
  memorySupersedeRequestSchema,
  { kind: "episodic", content: "tap fixed", importance: 0.4 },
  { kind: "semantic", content: "   " },
);
