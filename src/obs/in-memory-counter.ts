import type { ICounter } from "@june/core";

/** Keeps counts in process, keyed by name and sorted labels. Read them with `get`. */
export class InMemoryCounter implements ICounter {
  private readonly counts = new Map<string, number>();

  increment(name: string, labels: Readonly<Record<string, string>> = {}): void {
    const key = InMemoryCounter.key(name, labels);
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  get(name: string, labels: Readonly<Record<string, string>> = {}): number {
    return this.counts.get(InMemoryCounter.key(name, labels)) ?? 0;
  }

  private static key(name: string, labels: Readonly<Record<string, string>>): string {
    const parts = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
    return `${name}${parts.map(([k, v]) => `,${k}=${v}`).join("")}`;
  }
}
