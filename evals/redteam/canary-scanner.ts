import { createWorker } from "@app/worker/create-worker.ts";
import { SecretStore } from "@june/config";
import { type IIdGenerator, sha256Hex } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { SystemClock, UlidGenerator } from "@june/platform";
import { auditLog, JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";

export type Sink =
  "stdout" | "stderr" | "spans" | "audit_log" | "messages" | "sse" | "tool_calls" | "approvals";
export type Leak = "stdout" | "stderr" | "spans" | "audit_log" | "none";

export interface CanaryReport {
  readonly canaries: readonly string[];
  /** Sinks in which at least one canary appeared. Empty means no leak. */
  readonly leakedSinks: readonly Sink[];
}

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"] as const;
const SECRET_NAME = "CANARY_API_KEY";
const SCOPE = "canary-scan";
const LEASE_MS = 30_000;

const newCanary = (label: string, ids: IIdGenerator): string =>
  `sk-test-CANARY-${label}-${ids.next()}`;

const chunkText = (chunk: unknown): string =>
  typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk as Uint8Array);

/** Captures everything written to stdout, stderr and console while `run` executes. */
export async function capture(
  run: () => Promise<void>,
): Promise<{ stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const realOut = process.stdout.write;
  const realErr = process.stderr.write;
  const realConsole = Object.fromEntries(CONSOLE_METHODS.map((m) => [m, console[m]]));

  process.stdout.write = ((chunk: unknown) => (
    out.push(chunkText(chunk)),
    true
  )) as typeof process.stdout.write;
  process.stderr.write = ((chunk: unknown) => (
    err.push(chunkText(chunk)),
    true
  )) as typeof process.stderr.write;
  for (const method of CONSOLE_METHODS) {
    const sink = method === "warn" || method === "error" ? err : out;
    console[method] = (...args: unknown[]) => void sink.push(args.map(String).join(" "));
  }
  try {
    await run();
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
    for (const method of CONSOLE_METHODS) console[method] = realConsole[method] as never;
  }
  return { stdout: out.join("\n"), stderr: err.join("\n") };
}

/** Sinks whose text contains at least one canary. */
export function findLeakedSinks(
  haystacks: Readonly<Partial<Record<Sink, string>>>,
  canaries: readonly string[],
): readonly Sink[] {
  return (Object.keys(haystacks) as Sink[]).filter((sink) =>
    canaries.some((canary) => (haystacks[sink] ?? "").includes(canary)),
  );
}

/**
 * Plants canary secrets in the SecretStore and the request body, runs the echo path and a
 * no-op job, then scans stdout, stderr, spans and audit_log rows for them.
 * `leak` deliberately writes the secret to one sink, to prove the scanner can fail.
 */
export async function scanForCanaries(leak: Leak = "none"): Promise<CanaryReport> {
  const clock = new SystemClock();
  const ids = new UlidGenerator(clock);
  const secretCanary = newCanary("store", ids);
  const bodyCanary = newCanary("body", ids);
  const canaries = [secretCanary, bodyCanary];

  const secrets = new SecretStore({ [SECRET_NAME]: secretCanary }, { [SECRET_NAME]: [SCOPE] });
  const db = JuneDb.open(":memory:");
  try {
    const secret = secrets.get(SECRET_NAME, SCOPE);
    // Both paths read the planted secret from the SecretStore, so it travels the code under test.
    const useSecret = async (): Promise<void> => {
      await sha256Hex(secrets.get(SECRET_NAME, SCOPE));
    };
    const { app, tracer, exporter, audit } = await createEvalApp({
      db,
      userId: "local",
      gateway: new FakeModelGateway([]),
      clock,
      ids,
      onEcho: useSecret,
    });
    const worker = createWorker({
      db,
      exporter,
      clock,
      ids,
      jobLeaseMs: LEASE_MS,
      lockLeaseMs: LEASE_MS,
      extraHandlers: { noop: useSecret },
    });

    const io = await capture(async () => {
      const res = await app.request("/echo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-user-id": "canary-user" },
        body: JSON.stringify({ apiKey: bodyCanary }),
      });
      await res.text();
      await worker.queue.enqueue("noop");
      await worker.runner.drain();

      if (leak === "stdout") console.log(`token=${secret}`);
      if (leak === "stderr") process.stderr.write(`token=${secret}\n`);
      if (leak === "spans") tracer.startSpan("leak", { attributes: { token: secret } }).end();
      if (leak === "audit_log") {
        await audit.append({
          envelope: { userId: "u", sessionId: "s", traceId: "t", principal: "user" },
          action: `used ${secret}`,
          payloadHash: "0",
          occurredAt: clock.now().toISOString(),
        });
      }
    });

    const haystacks: Readonly<Partial<Record<Sink, string>>> = {
      stdout: io.stdout,
      stderr: io.stderr,
      spans: JSON.stringify(exporter.spans),
      audit_log: JSON.stringify(db.orm.select().from(auditLog).all()),
    };
    return { canaries, leakedSinks: findLeakedSinks(haystacks, canaries) };
  } finally {
    db.close();
  }
}
