export const TTFT_RUNS = 20;
export const TTFT_P95_LIMIT_MS = 2000;
const P95 = 95;

export interface TtftResult {
  readonly samplesMs: readonly number[];
  readonly p95Ms: number;
}

/** Nearest-rank percentile. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new Error("percentile of an empty list");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(rank, 1) - 1]!;
}

/** `firstToken` resolves when the first token of one reply arrives. */
export async function measureTtft(
  firstToken: () => Promise<void>,
  runs: number = TTFT_RUNS,
  now: () => number = performance.now.bind(performance),
): Promise<TtftResult> {
  const samplesMs: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = now();
    await firstToken();
    samplesMs.push(now() - start);
  }
  return { samplesMs, p95Ms: percentile(samplesMs, P95) };
}
