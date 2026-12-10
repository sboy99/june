import type { ModelPriceTable, ModelUsage } from "@june/core";

const TOKENS_PER_PRICE_UNIT = 1_000_000;

/**
 * Prices model usage. A model missing from the table costs zero and is reported through `warn`
 * once per model for the life of the table, so build one per process, not per Turn.
 */
export class PriceTable {
  private readonly warned = new Set<string>();

  constructor(
    private readonly prices: ModelPriceTable,
    private readonly warn: (message: string) => void,
  ) {}

  public costUsd(model: string, usage: ModelUsage): number {
    const price = Object.hasOwn(this.prices, model) ? this.prices[model] : undefined;
    if (price === undefined) {
      this.warnOnce(model);
      return 0;
    }
    return (
      (usage.inputTokens * price.inputPerMillion + usage.outputTokens * price.outputPerMillion) /
      TOKENS_PER_PRICE_UNIT
    );
  }

  private warnOnce(model: string): void {
    if (this.warned.has(model)) return;
    this.warned.add(model);
    this.warn(`No price for model "${model || "(unknown)"}": its cost counts as zero.`);
  }
}
