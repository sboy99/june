import { JuneError } from "../../api/errors.ts";

/** A refusal says why in June's words; anything else gets `fallback`, which says what to do. */
export const reason = (error: Error, fallback: string): string =>
  error instanceof JuneError && (error.kind === "validation" || error.kind === "not_found")
    ? error.message
    : fallback;
