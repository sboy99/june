import { z } from "zod";

/**
 * The body of an API route's error response. Two non-2xx responses differ: `/readyz` answers 503 with
 * its health report, and an unmatched route gets Hono's plain-text 404.
 */
export const errorResponseSchema = z.object({ error: z.string() });
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
