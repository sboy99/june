/** Runs `abort` when `signal` aborts, at once if it already has. */
export function onAbort(signal: AbortSignal | undefined, abort: () => void): void {
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", () => abort(), { once: true });
}
