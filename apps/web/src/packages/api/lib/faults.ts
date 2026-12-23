import type { StreamEvent } from "@june/contracts/stream";
import { JuneError } from "../errors.ts";
import type { TurnError } from "./script.ts";

/** Failures a test can force on the fake. */
export interface FakeFaults {
  /** The first `times` stream connections (default 1) drop after `after` events. */
  readonly disconnect?: { readonly after: number; readonly times?: number };
  /** The next Turn ends in this `error` event. */
  readonly turnError?: TurnError;
}

export function createFaults({ disconnect, turnError }: FakeFaults) {
  let drops = disconnect ? (disconnect.times ?? 1) : 0;
  let error = turnError;

  async function* dropping(events: AsyncIterable<StreamEvent>, after: number) {
    let count = 0;
    if (count < after) {
      for await (const event of events) {
        yield event;
        count += 1;
        if (count === after) break;
      }
      if (count < after) return;
    }
    throw new JuneError("network", "the stream dropped");
  }

  return {
    takeTurnError(): TurnError | undefined {
      const taken = error;
      error = undefined;
      return taken;
    },
    connection(events: AsyncIterable<StreamEvent>): AsyncIterable<StreamEvent> {
      if (!disconnect || drops === 0) return events;
      drops -= 1;
      return dropping(events, disconnect.after);
    },
  };
}
