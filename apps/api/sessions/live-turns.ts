import { type ILogger, safeErrorText } from "@june/core";
import type { InFlight } from "@june/lifecycle";

import { SAFE_MESSAGES } from "./turns/errors.ts";

/** One event of a Turn's log. Ids count from 1 within the Turn. */
export interface LoggedEvent {
  readonly id: number;
  readonly event: string;
  readonly data: unknown;
}

export interface TurnTiming {
  /** How long a Turn nobody is reading runs on before it is cancelled. */
  readonly disconnectGraceMs: number;
  /** How long a finished Turn's log is kept for a reader that comes back. */
  readonly retentionMs: number;
}

export const DEFAULT_TURN_TIMING: TurnTiming = {
  disconnectGraceMs: 30_000,
  retentionMs: 5 * 60_000,
};

export interface LiveTurnsDeps {
  /** Tracks running Turns so shutdown can let them finish or abort them. Omit and none are tracked. */
  readonly inFlight?: InFlight;
  readonly logger?: ILogger;
  readonly turnTiming?: TurnTiming;
}

interface TurnSource {
  readonly events: AsyncIterable<{ readonly event: string; readonly data: unknown }>;
  /** Called once the Turn has ended, before any reader sees the end. */
  readonly onEnd: (turnId: string | undefined) => Promise<void>;
}

/**
 * One Turn and the log of what it has emitted. It runs on its own, read or not; readers come and go,
 * and a Turn left with none for the grace period is cancelled.
 */
export class LiveTurn {
  private readonly abort = new AbortController();
  private readonly log: LoggedEvent[] = [];
  private changed = Promise.withResolvers<void>();
  private readers = 0;
  private ended = false;
  private graceTimer: ReturnType<typeof setTimeout> | undefined;
  private id: string | undefined;

  constructor(
    private readonly deps: LiveTurnsDeps,
    private readonly timing: TurnTiming,
    private readonly forget: (turn: LiveTurn) => void,
    /** The Idempotency key its message was sent under. */
    public readonly key: string | undefined,
  ) {}

  /** Aborts the Turn's work; fires on cancel and on the end of the grace period. */
  public get signal(): AbortSignal {
    return this.abort.signal;
  }

  /** Known once the Turn has emitted its `meta`. */
  public get turnId(): string | undefined {
    return this.id;
  }

  public get running(): boolean {
    return !this.ended;
  }

  /** Runs the Turn's events into the log. */
  public run(source: TurnSource): void {
    const drain = () => this.drain(source);
    this.startGrace();
    void (this.deps.inFlight ? this.deps.inFlight.track(this.abort, drain) : drain());
  }

  /** Drops a Turn whose request was rejected before it could run. */
  public discard(): void {
    this.end();
    this.forget(this);
  }

  public cancel(): void {
    this.abort.abort();
  }

  /** The events after id `after`, as the Turn emits them, until it ends or `signal` aborts. */
  public async *read(after: number, signal: AbortSignal): AsyncGenerator<LoggedEvent> {
    const wake = (): void => this.notify();
    signal.addEventListener("abort", wake);
    this.readers += 1;
    clearTimeout(this.graceTimer);
    try {
      for (let index = after; !signal.aborted;) {
        const next = this.log[index];
        if (next) {
          index += 1;
          yield next;
        } else if (this.ended) return;
        else await this.changed.promise;
      }
    } finally {
      signal.removeEventListener("abort", wake);
      this.readers -= 1;
      this.startGrace();
    }
  }

  private async drain({ events, onEnd }: TurnSource): Promise<void> {
    try {
      for await (const { event, data } of events) {
        if (event === "meta") this.id = (data as { turnId: string }).turnId;
        this.append(event, data);
      }
    } catch (error) {
      this.deps.logger?.error("turn.stream_failed", { error: safeErrorText(error) });
      this.append("error", { code: "internal", message: SAFE_MESSAGES.internal });
    }
    try {
      await onEnd(this.id);
    } catch (error) {
      this.deps.logger?.error("turn.end_failed", { error: safeErrorText(error) });
    } finally {
      this.end();
    }
  }

  private append(event: string, data: unknown): void {
    this.log.push({ id: this.log.length + 1, event, data });
    this.notify();
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.graceTimer);
    this.notify();
    setTimeout(() => this.forget(this), this.timing.retentionMs).unref();
  }

  private startGrace(): void {
    if (this.readers > 0 || this.ended) return;
    clearTimeout(this.graceTimer);
    this.graceTimer = setTimeout(() => this.cancel(), this.timing.disconnectGraceMs);
    this.graceTimer.unref();
  }

  private notify(): void {
    this.changed.resolve();
    this.changed = Promise.withResolvers();
  }
}

/**
 * The Turns of this process, running and recently finished, by Session. In memory only: a restart
 * loses the logs, along with the Loops that were writing them (ADR-0014).
 */
export class LiveTurns {
  private readonly timing: TurnTiming;
  /** Each Session's Turns, oldest first. */
  private bySession: ReadonlyMap<string, readonly LiveTurn[]> = new Map();

  constructor(private readonly deps: LiveTurnsDeps) {
    this.timing = deps.turnTiming ?? DEFAULT_TURN_TIMING;
  }

  /**
   * Registers a Turn before it starts, so that it can be cancelled from the first moment. Call `run`
   * or `discard` on it.
   */
  public open(sessionId: string, key?: string): LiveTurn {
    const forget = (done: LiveTurn) => this.remove(sessionId, done);
    const turn = new LiveTurn(this.deps, this.timing, forget, key);
    this.bySession = new Map([...this.bySession, [sessionId, [...this.turnsOf(sessionId), turn]]]);
    return turn;
  }

  /** The Session's latest Turn, or the one with `turnId`; undefined when no log of it is held. */
  public find(sessionId: string, turnId?: string): LiveTurn | undefined {
    const turns = this.turnsOf(sessionId);
    return turnId === undefined ? turns.at(-1) : turns.find((turn) => turn.turnId === turnId);
  }

  /** The Turn whose message was sent under `key`, if a log of it is held. */
  public findByKey(sessionId: string, key: string): LiveTurn | undefined {
    return this.turnsOf(sessionId).find((turn) => turn.key === key);
  }

  /** Cancels every running Turn of the Session; false when it had none. */
  public cancel(sessionId: string): boolean {
    const running = this.turnsOf(sessionId).filter((turn) => turn.running);
    for (const turn of running) turn.cancel();
    return running.length > 0;
  }

  private turnsOf(sessionId: string): readonly LiveTurn[] {
    return this.bySession.get(sessionId) ?? [];
  }

  private remove(sessionId: string, turn: LiveTurn): void {
    const kept = this.turnsOf(sessionId).filter((other) => other !== turn);
    const next = new Map(this.bySession);
    if (kept.length > 0) next.set(sessionId, kept);
    else next.delete(sessionId);
    this.bySession = next;
  }
}
