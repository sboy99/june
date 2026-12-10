import type { IEventBus, JuneEvent, Unsubscribe } from "@june/core";

type Handler = (event: JuneEvent) => void | Promise<void>;

/** Synchronous-order, in-process pub/sub. Every handler runs; failures are reported together. */
export class InProcessEventBus implements IEventBus {
  private readonly handlers = new Map<string, Set<Handler>>();

  public subscribe<TType extends JuneEvent["type"]>(
    type: TType,
    handler: (event: Extract<JuneEvent, { type: TType }>) => void | Promise<void>,
  ): Unsubscribe {
    const set = this.handlers.get(type) ?? new Set<Handler>();
    const entry = handler as Handler;
    set.add(entry);
    this.handlers.set(type, set);
    return () => {
      set.delete(entry);
    };
  }

  public async publish(event: JuneEvent): Promise<void> {
    const targets = [...(this.handlers.get(event.type) ?? [])];
    const results = await Promise.allSettled(targets.map(async (handler) => handler(event)));
    const errors = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        `${errors.length} event handler(s) failed for ${event.type}`,
      );
    }
  }
}
