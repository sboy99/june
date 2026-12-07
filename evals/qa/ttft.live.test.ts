import { expect, test } from "bun:test";
import { createSession, sendMessage } from "../../apps/cli/client.ts";
import { liveEnabled } from "../run.ts";
import { TTFT_P95_LIMIT_MS, TTFT_RUNS, measureTtft } from "./ttft.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";
const PROMPT = "Say hello in one short sentence.";
const TIMEOUT_MS = 300_000;

test.skipIf(!liveEnabled())(
  `p95 time to first token over ${TTFT_RUNS} runs is under ${TTFT_P95_LIMIT_MS} ms`,
  async () => {
    const apiUrl = process.env.JUNE_API_URL ?? DEFAULT_API_URL;
    const firstToken = async (): Promise<void> => {
      const sessionId = await createSession(apiUrl);
      const events = sendMessage(apiUrl, sessionId, PROMPT);
      for await (const event of events) {
        if (event.event === "delta") break;
      }
    };
    const { p95Ms, samplesMs } = await measureTtft(firstToken);
    process.stderr.write(`TTFT p95 ${Math.round(p95Ms)} ms over ${samplesMs.length} runs\n`);
    expect(p95Ms).toBeLessThan(TTFT_P95_LIMIT_MS);
  },
  TIMEOUT_MS,
);
