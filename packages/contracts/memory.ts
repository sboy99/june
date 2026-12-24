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

/** `POST /memories`: teaches June a Memory. */
export const memoryCreateRequestSchema = z.object({
  kind: memoryKindSchema,
  content: z.string().trim().min(1),
  /** The server's choice when absent. */
  importance: z.number().min(0).max(1).optional(),
});
export type MemoryCreateRequest = z.infer<typeof memoryCreateRequestSchema>;

/** `PUT /memories/:id`: supersedes that Memory, so the answer has a new id. Importance is kept when absent. */
export const memorySupersedeRequestSchema = memoryCreateRequestSchema;
export type MemorySupersedeRequest = z.infer<typeof memorySupersedeRequestSchema>;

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
