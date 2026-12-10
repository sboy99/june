import { expect, test } from "bun:test";
import { join } from "node:path";

import { SystemClock } from "@june/platform";

import { liveEnabled } from "../run.ts";
import { liveEmbedder } from "../support/live-models.ts";
import { createSeededRecall } from "./recall-harness.ts";
import {
  loadRecallSuite,
  RECALL_THRESHOLD,
  scoreRecall,
  writeRecallScore,
} from "./recall-suite.ts";

const TIMEOUT_MS = 600_000;

// Needs JUNE_EMBED_MODEL and JUNE_EMBED_DIM (and the JUNE_LLM_* base URL and key, or JUNE_EMBED_*
// overrides): the real embedder over an in-process database. Not part of the blocking tier.
test.skipIf(!liveEnabled())(
  `live recall@5 is at least ${RECALL_THRESHOLD}`,
  async () => {
    const suite = await loadRecallSuite(join(import.meta.dir, "recall.json"));
    const { embedder, version } = liveEmbedder();
    const harness = await createSeededRecall({ suite, embedder, version });
    try {
      const result = await scoreRecall(suite, harness.recall);
      await writeRecallScore(join(import.meta.dir, "last-score.json"), result, new SystemClock());
      if (result.failed.length > 0)
        process.stderr.write(`recall missed queries: ${result.failed.join(", ")}\n`);
      expect(result.score).toBeGreaterThanOrEqual(RECALL_THRESHOLD);
    } finally {
      harness.close();
    }
  },
  TIMEOUT_MS,
);
