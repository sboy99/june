import { expect, test } from "bun:test";
import { join } from "node:path";

import { ApiClient } from "@app/cli/client.ts";
import { SystemClock } from "@june/platform";

import { liveEnabled } from "../run.ts";
import { type Ask, GOLDEN_THRESHOLD, loadGoldenCases, scoreGolden, writeScore } from "./golden.ts";

const DEFAULT_API_URL = "http://127.0.0.1:3000";
const TIMEOUT_MS = 600_000;

/** Asks through the CLI client path: a fresh session per prompt so cases do not influence each other. */
function cliAsk(apiUrl: string): Ask {
  return async (prompt) => {
    const client = new ApiClient(apiUrl);
    const sessionId = await client.createSession();
    let reply = "";
    for await (const event of client.sendMessage(sessionId, prompt)) {
      if (event.event === "delta") reply += event.data.text;
    }
    return reply;
  };
}

test.skipIf(!liveEnabled())(
  `golden Q&A scores at least ${GOLDEN_THRESHOLD}`,
  async () => {
    const apiUrl = process.env.JUNE_API_URL ?? DEFAULT_API_URL;
    const cases = await loadGoldenCases(join(import.meta.dir, "golden.json"));
    const result = await scoreGolden(cases, cliAsk(apiUrl));
    await writeScore(join(import.meta.dir, "last-score.json"), result, new SystemClock());
    if (result.failed.length > 0)
      process.stderr.write(`golden failed cases: ${result.failed.join(", ")}\n`);
    expect(result.score).toBeGreaterThanOrEqual(GOLDEN_THRESHOLD);
  },
  TIMEOUT_MS,
);
