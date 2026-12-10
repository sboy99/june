export type MetricLabels = Readonly<Record<string, string>>;

/**
 * Operator-facing measurements. A counter only goes up; a histogram records one value per
 * observation (latencies, lags, token counts per call). `obs` supplies the implementation.
 */
export interface IMetrics {
  /** Adds `by` (default 1) to the counter for `name` and `labels`. */
  counter(name: string, labels?: MetricLabels, by?: number): void;
  /** Records one observation under `name` and `labels`. */
  histogram(name: string, value: number, labels?: MetricLabels): void;
}

/** Metric names, so a producer and its readers agree. */
export const METRIC = {
  turnLatencyMs: "turn.latency_ms",
  modelTokens: "model.tokens",
  modelCostUsd: "model.cost_usd",
  gateVerdict: "gate.verdict",
  jobLagMs: "job.lag_ms",
  breakerTransition: "model.breaker.transition",
  breakerState: "model.breaker.state",
  /** Estimated tokens per context component of a Turn, labelled `component`. */
  contextTokens: "context.tokens",
} as const;

/** Breaker states as numbers, for the `model.breaker.state` histogram. */
export const BREAKER_STATE_VALUE = { closed: 0, half_open: 1, open: 2 } as const;
