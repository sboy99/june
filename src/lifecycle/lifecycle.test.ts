import { describe, expect, test } from "bun:test";

import { InFlight } from "./in-flight.ts";
import { Lifecycle, type SignalSource } from "./lifecycle.ts";

class FakeSignals implements SignalSource {
  readonly handlers = new Map<string, () => void>();
  public once(signal: string, handler: () => void): void {
    this.handlers.set(signal, handler);
  }
  public emit(signal: string): void {
    this.handlers.get(signal)?.();
  }
}

describe("Lifecycle", () => {
  test("runs hooks in registration order, each awaited before the next", async () => {
    const order: string[] = [];
    const lifecycle = new Lifecycle();
    lifecycle.register("stop-accepting", async () => {
      await Bun.sleep(5);
      order.push("stop-accepting");
    });
    lifecycle.register("drain", () => void order.push("drain"));
    lifecycle.register("close-db", () => void order.push("close-db"));

    await lifecycle.shutdown("test");

    expect(order).toEqual(["stop-accepting", "drain", "close-db"]);
  });

  test("a failing hook does not stop the rest, and is reported", async () => {
    const order: string[] = [];
    const failures: string[] = [];
    const lifecycle = new Lifecycle({ onHookError: (name) => failures.push(name) });
    lifecycle.register("a", () => {
      throw new Error("boom");
    });
    lifecycle.register("b", () => void order.push("b"));

    await lifecycle.shutdown("test");

    expect(order).toEqual(["b"]);
    expect(failures).toEqual(["a"]);
  });

  test("a second shutdown shares the first and runs no hook twice", async () => {
    let runs = 0;
    const lifecycle = new Lifecycle();
    lifecycle.register("once", () => void (runs += 1));

    await Promise.all([lifecycle.shutdown("a"), lifecycle.shutdown("b")]);

    expect(runs).toBe(1);
  });

  test("SIGINT and SIGTERM both start the shutdown, then exit with code 0", async () => {
    const signals = new FakeSignals();
    const exits: number[] = [];
    const ran: string[] = [];
    const lifecycle = new Lifecycle({ exit: (code) => exits.push(code) });
    lifecycle.register("hook", () => void ran.push("hook"));
    lifecycle.listen(signals);

    signals.emit("SIGTERM");
    await lifecycle.shutdown("wait");

    expect(ran).toEqual(["hook"]);
    expect(exits).toEqual([0]);
    expect([...signals.handlers.keys()].sort()).toEqual(["SIGINT", "SIGTERM"]);
  });

  test("reports whether shutdown has begun", async () => {
    const lifecycle = new Lifecycle();
    expect(lifecycle.stopping).toBe(false);
    const done = lifecycle.shutdown("test");
    expect(lifecycle.stopping).toBe(true);
    await done;
  });
});

describe("InFlight", () => {
  test("drain waits for tracked work that finishes within the grace period", async () => {
    const inFlight = new InFlight();
    let finished = false;
    void inFlight.track(new AbortController(), async () => {
      await Bun.sleep(10);
      finished = true;
    });

    await inFlight.drain(1_000);

    expect(finished).toBe(true);
  });

  test("drain aborts work that outlives the grace period, then waits for it to wind down", async () => {
    const inFlight = new InFlight();
    const abort = new AbortController();
    let wound = false;
    void inFlight.track(abort, async () => {
      await new Promise<void>((resolve) => abort.signal.addEventListener("abort", () => resolve()));
      wound = true;
    });

    await inFlight.drain(10);

    expect(abort.signal.aborted).toBe(true);
    expect(wound).toBe(true);
  });

  test("drain returns at once when nothing is tracked, and settled work is forgotten", async () => {
    const inFlight = new InFlight();
    await inFlight.track(new AbortController(), async () => {});
    expect(inFlight.size).toBe(0);
    await inFlight.drain(1_000);
  });

  test("a rejecting task does not break drain", async () => {
    const inFlight = new InFlight();
    void inFlight
      .track(new AbortController(), async () => {
        throw new Error("failed");
      })
      .catch(() => {});
    await inFlight.drain(1_000);
  });
});
