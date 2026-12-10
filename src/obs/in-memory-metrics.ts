import type { IMetrics, MetricLabels } from "@june/core";

export type MetricPoint =
  | {
      readonly name: string;
      readonly type: "counter";
      readonly labels: MetricLabels;
      readonly value: number;
    }
  | {
      readonly name: string;
      readonly type: "histogram";
      readonly labels: MetricLabels;
      readonly count: number;
      readonly sum: number;
      readonly min: number;
      readonly max: number;
    };

interface Series {
  readonly name: string;
  readonly labels: MetricLabels;
}
interface CounterSeries extends Series {
  readonly value: number;
}
interface HistogramSeries extends Series {
  readonly count: number;
  readonly sum: number;
  readonly min: number;
  readonly max: number;
}

const seriesKey = (name: string, labels: MetricLabels): string =>
  `${name}${Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `,${k}=${v}`)
    .join("")}`;

/** Keeps counters and histogram summaries in process, keyed by name and sorted labels. Read them with `snapshot`. */
export class InMemoryMetrics implements IMetrics {
  private counters = new Map<string, CounterSeries>();
  private histograms = new Map<string, HistogramSeries>();

  public counter(name: string, labels: MetricLabels = {}, by = 1): void {
    const key = seriesKey(name, labels);
    const current = this.counters.get(key);
    this.counters = new Map(this.counters).set(key, {
      name,
      labels,
      value: (current?.value ?? 0) + by,
    });
  }

  public histogram(name: string, value: number, labels: MetricLabels = {}): void {
    const key = seriesKey(name, labels);
    const c = this.histograms.get(key);
    const next: HistogramSeries = c
      ? {
          name,
          labels,
          count: c.count + 1,
          sum: c.sum + value,
          min: Math.min(c.min, value),
          max: Math.max(c.max, value),
        }
      : { name, labels, count: 1, sum: value, min: value, max: value };
    this.histograms = new Map(this.histograms).set(key, next);
  }

  public counterValue(name: string, labels: MetricLabels = {}): number {
    return this.counters.get(seriesKey(name, labels))?.value ?? 0;
  }

  /** The histogram summary for `name` and `labels`, or undefined when nothing was observed. */
  public histogramSummary(
    name: string,
    labels: MetricLabels = {},
  ): Omit<HistogramSeries, "name" | "labels"> | undefined {
    const found = this.histograms.get(seriesKey(name, labels));
    return found && { count: found.count, sum: found.sum, min: found.min, max: found.max };
  }

  /** Every counter, then every histogram, cumulative since the process started. */
  public snapshot(): readonly MetricPoint[] {
    return [
      ...[...this.counters.values()].map((c): MetricPoint => ({
        name: c.name,
        type: "counter",
        labels: c.labels,
        value: c.value,
      })),
      ...[...this.histograms.values()].map((h): MetricPoint => ({
        name: h.name,
        type: "histogram",
        labels: h.labels,
        count: h.count,
        sum: h.sum,
        min: h.min,
        max: h.max,
      })),
    ];
  }
}
