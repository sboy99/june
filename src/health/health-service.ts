import { safeErrorText } from "@june/core";
import type {
  Envelope,
  IClock,
  IIdGenerator,
  ILogger,
  IModelGateway,
  IWorkerHeartbeat,
} from "@june/core";

/** How long a model probe result (pass or fail) is reused. */
export const MODEL_PROBE_TTL_MS = 30_000;
/** A worker heartbeat older than this is stale (the worker polls every 2 s). */
export const WORKER_STALE_MS = 30_000;

export type CheckResult = "ok" | "fail";

export interface ReadyReport {
  /** False when the db, sqlite-vec or the model probe fails. A stale worker never fails it (ADR-0005). */
  readonly ready: boolean;
  readonly checks: {
    readonly db: CheckResult;
    readonly vec: CheckResult;
    readonly model: CheckResult;
  };
  readonly worker: "ok" | "stale";
}

export interface HealthDeps {
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** The gateway the model probe calls, on the `small` tier. */
  readonly gateway: IModelGateway;
  readonly heartbeat: IWorkerHeartbeat;
  /** Throws unless june.db is open and answering. */
  readonly checkDb: () => void;
  /** Throws unless sqlite-vec is loaded. */
  readonly checkVec: () => void;
  readonly logger?: ILogger;
  readonly modelProbeTtlMs?: number;
  readonly workerStaleMs?: number;
}

interface CachedProbe {
  readonly result: CheckResult;
  readonly expiresAt: number;
}

const attempt = (check: () => void): CheckResult => {
  try {
    check();
    return "ok";
  } catch {
    return "fail";
  }
};

/** `/healthz` (liveness) and `/readyz` (readiness). Reports carry check names and verdicts, never error text. */
export class HealthService {
  private cachedProbe: CachedProbe | undefined;
  private probeInFlight: Promise<CheckResult> | undefined;

  constructor(private readonly deps: HealthDeps) {}

  public live(): { readonly status: "ok" } {
    return { status: "ok" };
  }

  public async ready(): Promise<ReadyReport> {
    const [model, worker] = await Promise.all([this.modelCheck(), this.workerCheck()]);
    const checks = { db: attempt(this.deps.checkDb), vec: attempt(this.deps.checkVec), model };
    const ready = Object.values(checks).every((result) => result === "ok");
    return { ready, checks, worker };
  }

  private modelCheck(): Promise<CheckResult> {
    const nowMs = this.deps.clock.now().getTime();
    if (this.cachedProbe && nowMs < this.cachedProbe.expiresAt)
      return Promise.resolve(this.cachedProbe.result);
    this.probeInFlight ??= this.probeModel().finally(() => {
      this.probeInFlight = undefined;
    });
    return this.probeInFlight;
  }

  private async probeModel(): Promise<CheckResult> {
    const result = await this.callModel();
    const ttl = this.deps.modelProbeTtlMs ?? MODEL_PROBE_TTL_MS;
    this.cachedProbe = { result, expiresAt: this.deps.clock.now().getTime() + ttl };
    return result;
  }

  private async callModel(): Promise<CheckResult> {
    const envelope: Envelope = {
      userId: "system",
      sessionId: "health:probe",
      traceId: this.deps.ids.nextTraceId(),
      principal: "scheduler",
    };
    try {
      const stream = this.deps.gateway.stream(
        { envelope, messages: [{ role: "user", content: "ping" }], maxTokens: 1 },
        "small",
      );
      for await (const _chunk of stream) {
        // Any answer proves the provider is up; the probe is bounded by maxTokens.
      }
      return "ok";
    } catch (error) {
      this.deps.logger?.warn("health.model_probe_failed", { error: safeErrorText(error) });
      return "fail";
    }
  }

  private async workerCheck(): Promise<"ok" | "stale"> {
    const staleMs = this.deps.workerStaleMs ?? WORKER_STALE_MS;
    try {
      const latest = await this.deps.heartbeat.latest();
      return latest !== null && this.deps.clock.now().getTime() - latest <= staleMs
        ? "ok"
        : "stale";
    } catch {
      return "stale";
    }
  }
}
