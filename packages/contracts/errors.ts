import { z } from "zod";

/** The body of every non-2xx API response. */
export const errorResponseSchema = z.object({ error: z.string() });
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
