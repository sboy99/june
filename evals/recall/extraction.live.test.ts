import { expect, test } from "bun:test";
import { join } from "node:path";

import { SystemClock } from "@june/platform";

import { liveEnabled } from "../run.ts";
import { liveGateway } from "../support/live-models.ts";
import { runExtractionCase } from "./extraction-harness.ts";
import { loadExtractionCases, scoreExtraction, writeExtractionScore } from "./extraction-suite.ts";

const PER_CASE_TIMEOUT_MS = 60_000;
const CASE_COUNT_UPPER_BOUND = 40;

// Needs JUNE_LLM_BASE_URL, JUNE_LLM_API_KEY and JUNE_LLM_MODEL_MAIN (optionally JUNE_LLM_MODEL_SMALL):
// the real `small` model reads each scripted Turn. The score is recorded, not gated.
test.skipIf(!liveEnabled())(
  "live extraction quality score is recorded",
  async () => {
    const cases = await loadExtractionCases(join(import.meta.dir, "extraction.json"));
    const gateway = liveGateway();
    const result = await scoreExtraction(cases, (testCase) =>
      runExtractionCase(testCase, { gateway }),
    );
    await writeExtractionScore(
      join(import.meta.dir, "extraction-score.json"),
      result,
      new SystemClock(),
    );
    process.stderr.write(
      `extraction quality ${result.passed}/${result.total}; failed: ${result.failed.join(", ") || "none"}\n`,
    );
    expect(result.total).toBe(cases.length);
  },
  PER_CASE_TIMEOUT_MS * CASE_COUNT_UPPER_BOUND,
);
