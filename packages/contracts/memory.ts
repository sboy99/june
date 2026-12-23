import { z } from "zod";

import { memoryIdSchema } from "./ids.ts";

const memoryKindSchema = z.enum(["semantic", "episodic"]);
export type MemoryKind = z.infer<typeof memoryKindSchema>;

/** One live Memory as `GET /memories` sends it. */
export const memorySchema = z.object({
  id: memoryIdSchema,
  kind: memoryKindSchema,
  content: z.string(),
  importance: z.number().min(0).max(1),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
});
export type Memory = z.infer<typeof memorySchema>;

/** `GET /memories`. */
export const memoryListSchema = z.array(memorySchema);

/** The query of `GET /memories`. */
export const memoryListQuerySchema = z.object({ kind: memoryKindSchema.optional() });
export type MemoryListQuery = z.infer<typeof memoryListQuerySchema>;

const count = z.number().int().nonnegative();

/** `DELETE /memories`: what a full forget removed and queued. */
export const forgetAllResponseSchema = z.object({
  memoriesRemoved: count,
  feedbackRemoved: count,
  affectRemoved: z.boolean(),
  skillsForgetQueued: z.literal(true),
});
export type ForgetAllResponse = z.infer<typeof forgetAllResponseSchema>;
