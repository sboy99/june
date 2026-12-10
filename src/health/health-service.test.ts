import { describe, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type { Chunk, IModelGateway, IWorkerHeartbeat, ModelRequest, Tier } from "@june/core";

import { type HealthDeps, HealthService } from "./health-service.ts";

class CountingGateway implements IModelGateway {
  readonly calls: { request: ModelRequest; tier: Tier }[] = [];
  constructor(private readonly outcome: "ok" | "fail") {}
  public async *stream(request: ModelRequest, tier: Tier): AsyncGenerator<Chunk> {
    this.calls.push({ request, tier });
    if (this.outcome === "fail") throw new Error("provider down sk-secret");
    yield { type: "delta", text: "." };
  }
}

const heartbeatAt = (at: number | null): IWorkerHeartbeat => ({
  beat: async () => {},
  latest: async () => at,
});

function setup(over: Partial<HealthDeps> = {}) {
  const clock = fakeClock(1_000_000);
  const gateway = new CountingGateway("ok");
  const deps: HealthDeps = {
    clock,
    ids: fakeIds(),
    gateway,
    heartbeat: heartbeatAt(1_000_000),
    checkDb: () => {},
    checkVec: () => {},
    ...over,
  };
  return { service: new HealthService(deps), clock, gateway: over.gateway ?? gateway };
}

describe("HealthService.live", () => {
  test("answers ok without touching the db, the model or the worker", () => {
    const { service, gateway } = setup({
      checkDb: () => {
        throw new Error("db down");
      },
    });

    expect(service.live()).toEqual({ status: "ok" });
    expect((gateway as CountingGateway).calls).toHaveLength(0);
  });
});

describe("HealthService.ready", () => {
  test("is ready when the db, sqlite-vec and the model all answer", async () => {
    const { service } = setup();

    expect(await service.ready()).toEqual({
      ready: true,
      checks: { db: "ok", vec: "ok", model: "ok" },
      worker: "ok",
    });
  });

  test("probes the model with one token on the small tier", async () => {
    const { service, gateway } = setup();

    await service.ready();

    const [call] = (gateway as CountingGateway).calls;
    expect(call?.tier).toBe("small");
    expect(call?.request.maxTokens).toBe(1);
  });

  test("a closed db fails readiness", async () => {
    const { service } = setup({
      checkDb: () => {
        throw new Error("closed");
      },
    });

    const report = await service.ready();

    expect(report.ready).toBe(false);
    expect(report.checks.db).toBe("fail");
  });

  test("a missing sqlite-vec fails readiness", async () => {
    const { service } = setup({
      checkVec: () => {
        throw new Error("no vec");
      },
    });

    const report = await service.ready();

    expect(report.ready).toBe(false);
    expect(report.checks.vec).toBe("fail");
  });

  test("a failing model call fails readiness and its error text stays out of the report", async () => {
    const { service } = setup({ gateway: new CountingGateway("fail") });

    const report = await service.ready();

    expect(report.ready).toBe(false);
    expect(report.checks.model).toBe("fail");
    expect(JSON.stringify(report)).not.toContain("sk-secret");
  });

  test("the model probe is cached for 30 seconds, failures included", async () => {
    const { service, clock, gateway } = setup();

    await service.ready();
    await service.ready();
    clock.advance(29_999);
    await service.ready();
    expect((gateway as CountingGateway).calls).toHaveLength(1);

    clock.advance(1);
    await service.ready();
    expect((gateway as CountingGateway).calls).toHaveLength(2);
  });

  test("concurrent readiness checks share one model call", async () => {
    const { service, gateway } = setup();

    await Promise.all([service.ready(), service.ready(), service.ready()]);

    expect((gateway as CountingGateway).calls).toHaveLength(1);
  });

  test("a stale worker heartbeat is reported but does not fail readiness", async () => {
    const { service } = setup({ heartbeat: heartbeatAt(1_000_000 - 60_000) });

    const report = await service.ready();

    expect(report.worker).toBe("stale");
    expect(report.ready).toBe(true);
  });

  test("no heartbeat at all counts as stale", async () => {
    const { service } = setup({ heartbeat: heartbeatAt(null) });

    expect((await service.ready()).worker).toBe("stale");
  });

  test("a heartbeat within the stale window is ok", async () => {
    const { service } = setup({ heartbeat: heartbeatAt(1_000_000 - 5_000) });

    expect((await service.ready()).worker).toBe("ok");
  });

  test("a heartbeat read that throws counts as stale", async () => {
    const { service } = setup({
      heartbeat: {
        beat: async () => {},
        latest: async () => {
          throw new Error("locked");
        },
      },
    });

    const report = await service.ready();

    expect(report.worker).toBe("stale");
    expect(report.ready).toBe(true);
  });
});
